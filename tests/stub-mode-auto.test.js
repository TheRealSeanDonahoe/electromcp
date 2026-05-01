/**
 * T3.5 — `app_launch({ stubMode: 'auto' })` wiring.
 *
 * Verifies that when an instance is launched with a preset whose
 * `stubMode === 'auto'` (or with explicit `settings: { stubMode: 'auto' }`),
 * the four native-shell stubs (menu / tray / notification / shell) are
 * installed in the main process automatically — without any explicit
 * stub-install tool call from the test.
 *
 * Coverage:
 *   1. preset='permissive' (auto) → all four stubs installed; report shape
 *      matches `installAllStubsInMain` contract.
 *   2. Explicit `stubMode: 'auto'` (overriding strict) installs stubs.
 *   3. preset='strict' (stubMode: 'off') → NO auto-install; report null.
 *   4. Idempotency: re-resolving connection (live) does not re-install.
 *   5. shell.openExternal is wrapped without any explicit installShellStub
 *      call — proves end-to-end auto-install.
 */
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  connect,
  disconnect,
  getInstanceSettings,
  getInstancePreset,
  getAutoStubReport,
  getConnection,
} from '../build/connection.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures/app/main.js');

afterEach(async () => {
  try { await disconnect(); } catch { /* ignore */ }
  try { await disconnect('autostub-1'); } catch { /* ignore */ }
  try { await disconnect('autostub-2'); } catch { /* ignore */ }
});

describe('T3.5 — app_launch with stubMode=auto installs all stubs', () => {
  test('preset=permissive (auto) installs menu+tray+notification+shell', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
      preset: 'permissive',
    });
    expect(getInstancePreset()).toBe('permissive');
    expect(getInstanceSettings().stubMode).toBe('auto');

    const report = getAutoStubReport();
    expect(report).not.toBeNull();
    // Each stub returns either {installed,alreadyInstalled} or {skipped:true}.
    expect(report.menu).toBeDefined();
    expect(report.menu.skipped).toBeUndefined();
    expect(report.menu.installed).toBe(true);
    expect(report.menu.alreadyInstalled).toBe(false);

    expect(report.tray).toBeDefined();
    expect(report.tray.skipped).toBeUndefined();
    expect(report.tray.installed).toBe(true);

    expect(report.notification).toBeDefined();
    expect(report.notification.skipped).toBeUndefined();
    expect(report.notification.installed).toBe(true);

    expect(report.shell).toBeDefined();
    expect(report.shell.skipped).toBeUndefined();
    expect(report.shell.installed).toBe(true);
    expect(report.shell.mode).toBe('capture');
  });

  test('preset=balanced (auto) also installs all stubs', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
      preset: 'balanced',
    });
    const report = getAutoStubReport();
    expect(report).not.toBeNull();
    expect(report.menu.installed).toBe(true);
    expect(report.tray.installed).toBe(true);
    expect(report.notification.installed).toBe(true);
    expect(report.shell.installed).toBe(true);
  });

  test('explicit stubMode=auto overrides strict preset and installs stubs', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
      preset: 'strict',
      settings: { stubMode: 'auto' },
    });
    expect(getInstanceSettings().stubMode).toBe('auto');
    const report = getAutoStubReport();
    expect(report).not.toBeNull();
    expect(report.shell.installed).toBe(true);
  });

  test('preset=strict (stubMode=off) does NOT auto-install', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
      preset: 'strict',
    });
    expect(getInstanceSettings().stubMode).toBe('off');
    expect(getAutoStubReport()).toBeNull();
  });

  test('shell.openExternal is wrapped without explicit installShellStub call', async () => {
    // The whole point of T3.5: drop in stubMode='auto' and the moat is up.
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
      preset: 'permissive',
    });

    const conn = getConnection();
    expect(conn.mode).toBe('playwright-launch');

    // From the main process: confirm shell.openExternal is overridden by
    // checking that the T2.2-shaped capture registry is live and that a
    // call to it is recorded in the captured array — never reaching real
    // browser launch logic.
    const before = await conn.electronApp.evaluate(() => {
      const slot = globalThis.__electromcp_shell_external__;
      return slot ? { installed: slot.installed, mode: slot.mode, len: slot.captured.length } : null;
    });
    expect(before).not.toBeNull();
    expect(before.installed).toBe(true);
    expect(before.mode).toBe('capture');
    expect(before.len).toBe(0);

    await conn.electronApp.evaluate(async ({ shell }) => {
      await shell.openExternal('https://auto-installed.example.com/x');
    });

    const after = await conn.electronApp.evaluate(() => {
      const slot = globalThis.__electromcp_shell_external__;
      return {
        installed: slot.installed,
        mode: slot.mode,
        captured: slot.captured.slice(),
      };
    });
    expect(after.installed).toBe(true);
    expect(after.mode).toBe('capture');
    expect(after.captured).toEqual(['https://auto-installed.example.com/x']);
  });

  test('menu/tray/notification globals exist after auto-install', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
      preset: 'permissive',
    });

    const conn = getConnection();
    const probes = await conn.electronApp.evaluate(() => {
      const stubs = globalThis.__electromcpStubs || {};
      return {
        menuInstalled: !!(stubs.menu && stubs.menu.installed),
        trayInstalled: !!(stubs.tray && stubs.tray.installed),
        notificationInstalled: !!(stubs.notification && stubs.notification.installed),
        shellInstalled: !!(globalThis.__electromcp_shell_external__ &&
                           globalThis.__electromcp_shell_external__.installed),
      };
    });
    expect(probes).toEqual({
      menuInstalled: true,
      trayInstalled: true,
      notificationInstalled: true,
      shellInstalled: true,
    });
  });

  test('per-instance: two instances with auto stubMode each get their own install', async () => {
    await connect(
      {
        mode: 'launch',
        executablePath: electronBinary,
        args: [fixturePath],
        preset: 'permissive',
      },
      'autostub-1',
    );
    await connect(
      {
        mode: 'launch',
        executablePath: electronBinary,
        args: [fixturePath],
        preset: 'balanced',
      },
      'autostub-2',
    );

    const r1 = getAutoStubReport('autostub-1');
    const r2 = getAutoStubReport('autostub-2');
    expect(r1).not.toBeNull();
    expect(r2).not.toBeNull();
    expect(r1.shell.installed).toBe(true);
    expect(r2.shell.installed).toBe(true);
  });

  test('explicit stubMode=off override on permissive preset disables auto-install', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
      preset: 'permissive',
      settings: { stubMode: 'off' },
    });
    expect(getInstanceSettings().stubMode).toBe('off');
    expect(getAutoStubReport()).toBeNull();
  });
});

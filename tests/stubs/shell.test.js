// T3.4 — shell.openExternal stub end-to-end test (auto-mode wiring).
//
// Verifies the auto-mode installer reuses T2.2's __electromcp_shell_external__
// registry symbol so a downstream sugar tool call accumulates into the same
// captured array.

import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';
import {
  installShellStubInMain,
  getShellCallsInMain,
  uninstallShellStubInMain,
} from '../../build/stubs/shell.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, '..', 'fixtures', 'raw-dev', 'main.js');

describe('T3.4 — shell.openExternal auto-mode installer', () => {
  let electronApp;

  afterEach(async () => {
    if (electronApp) {
      try { await electronApp.evaluate(uninstallShellStubInMain).catch(() => {}); } catch { /* ignore */ }
      try { await electronApp.close(); } catch { /* swallow */ }
      electronApp = undefined;
    }
  });

  test('install captures URLs into T2.2 registry symbol', async () => {
    electronApp = await electron.launch({
      executablePath: electronBinary,
      args: [fixturePath],
    });

    const r = await electronApp.evaluate(installShellStubInMain, { mode: 'capture' });
    expect(r.installed).toBe(true);
    expect(r.alreadyInstalled).toBe(false);

    // Drive shell.openExternal directly from main; should be captured.
    await electronApp.evaluate(async ({ shell }) => {
      await shell.openExternal('https://example.com/a');
      await shell.openExternal('https://example.com/b');
    });

    const calls = await electronApp.evaluate(getShellCallsInMain);
    expect(calls.installed).toBe(true);
    expect(calls.calls.length).toBe(2);
    expect(calls.calls[0].url).toBe('https://example.com/a');
    expect(calls.calls[1].url).toBe('https://example.com/b');

    // Confirm the T2.2 registry symbol is the one populated.
    const sharedSym = await electronApp.evaluate(() => {
      const slot = globalThis.__electromcp_shell_external__;
      return slot ? { installed: slot.installed, len: slot.captured.length, mode: slot.mode } : null;
    });
    expect(sharedSym).not.toBeNull();
    expect(sharedSym.installed).toBe(true);
    expect(sharedSym.len).toBe(2);
    expect(sharedSym.mode).toBe('capture');
  });

  test('idempotent install returns alreadyInstalled:true on second call', async () => {
    electronApp = await electron.launch({
      executablePath: electronBinary,
      args: [fixturePath],
    });

    const r1 = await electronApp.evaluate(installShellStubInMain, { mode: 'capture' });
    const r2 = await electronApp.evaluate(installShellStubInMain, { mode: 'pass-through' });
    expect(r1.installed).toBe(true);
    expect(r2.installed).toBe(false);
    expect(r2.alreadyInstalled).toBe(true);
    // Mode flips even on already-installed.
    expect(r2.mode).toBe('pass-through');
  });

  test('uninstall restores the original openExternal', async () => {
    electronApp = await electron.launch({
      executablePath: electronBinary,
      args: [fixturePath],
    });

    await electronApp.evaluate(installShellStubInMain, { mode: 'capture' });
    const restored = await electronApp.evaluate(uninstallShellStubInMain);
    expect(restored.uninstalled).toBe(true);

    // After restore the slot reports uninstalled.
    const calls = await electronApp.evaluate(getShellCallsInMain);
    expect(calls.installed).toBe(false);
  });
});

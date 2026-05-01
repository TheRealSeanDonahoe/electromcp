// T3.3 — Notification stub end-to-end test under real Electron.

import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';
import {
  installNotificationStubInMain,
  assertNotificationInMain,
  uninstallNotificationStubInMain,
} from '../../build/stubs/notification.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, '..', 'fixtures', 'raw-dev', 'main.js');

describe('T3.3 — electron_stub_notification + notification_assert', () => {
  let electronApp;

  afterEach(async () => {
    if (electronApp) {
      try { await electronApp.evaluate(uninstallNotificationStubInMain).catch(() => {}); } catch { /* ignore */ }
      try { await electronApp.close(); } catch { /* swallow */ }
      electronApp = undefined;
    }
  });

  test('Notification constructor captures title/body/silent', async () => {
    electronApp = await electron.launch({
      executablePath: electronBinary,
      args: [fixturePath],
    });
    await electronApp.firstWindow();

    const installResult = await electronApp.evaluate(installNotificationStubInMain);
    expect(installResult.installed).toBe(true);

    const captured = await electronApp.evaluate(({ Notification }) => {
      const n = new Notification({
        title: 'Build complete',
        body: 'All tests passed',
        silent: true,
      });
      n.show();
      return {
        total: globalThis.__electromcpStubs.notification.instances.length,
        title: globalThis.__electromcpStubs.notification.instances[0].title,
        body: globalThis.__electromcpStubs.notification.instances[0].body,
        silent: globalThis.__electromcpStubs.notification.instances[0].silent,
        shown: globalThis.__electromcpStubs.notification.instances[0].shown,
      };
    });
    expect(captured.total).toBe(1);
    expect(captured.title).toBe('Build complete');
    expect(captured.body).toBe('All tests passed');
    expect(captured.silent).toBe(true);
    expect(captured.shown).toBe(true);
  });

  test('notification_assert matches by substring', async () => {
    electronApp = await electron.launch({
      executablePath: electronBinary,
      args: [fixturePath],
    });
    await electronApp.firstWindow();
    await electronApp.evaluate(installNotificationStubInMain);
    await electronApp.evaluate(({ Notification }) => {
      new Notification({ title: 'Welcome back, sean', body: 'You have 3 new messages' }).show();
      new Notification({ title: 'Reminder', body: 'Standup in 5 minutes' }).show();
    });

    const matchTitle = await electronApp.evaluate(assertNotificationInMain, { title: 'Welcome' });
    expect(matchTitle.ok).toBe(true);
    expect(matchTitle.matchCount).toBe(1);
    expect(matchTitle.total).toBe(2);
    expect(matchTitle.matches[0].title).toContain('Welcome');

    const matchBody = await electronApp.evaluate(assertNotificationInMain, { body: 'minutes' });
    expect(matchBody.ok).toBe(true);
    expect(matchBody.matchCount).toBe(1);

    const both = await electronApp.evaluate(assertNotificationInMain, {
      title: 'Welcome',
      body: 'messages',
    });
    expect(both.ok).toBe(true);
    expect(both.matchCount).toBe(1);

    const miss = await electronApp.evaluate(assertNotificationInMain, { title: 'nope' });
    expect(miss.ok).toBe(false);
    expect(miss.matchCount).toBe(0);
  });

  test('Notification.show() does not actually display (no-op)', async () => {
    electronApp = await electron.launch({
      executablePath: electronBinary,
      args: [fixturePath],
    });
    await electronApp.firstWindow();
    await electronApp.evaluate(installNotificationStubInMain);
    // If show() were calling native code we'd potentially throw on headless CI;
    // here we simply confirm it returns without error and records `shown`.
    const ok = await electronApp.evaluate(({ Notification }) => {
      const n = new Notification({ title: 'x', body: 'y' });
      n.show();
      n.close();
      return globalThis.__electromcpStubs.notification.instances[0];
    });
    expect(ok.shown).toBe(true);
    expect(ok.closed).toBe(true);
  });

  test('assert before install reports stub-not-installed', async () => {
    electronApp = await electron.launch({
      executablePath: electronBinary,
      args: [fixturePath],
    });
    await electronApp.firstWindow();
    const r = await electronApp.evaluate(assertNotificationInMain, { title: 'x' });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/not installed/);
  });
});

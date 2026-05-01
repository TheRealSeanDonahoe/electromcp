// T3.2 — Tray stub end-to-end test under real Electron.
//
// Launches raw-dev, installs the Tray ctor wrapper, has the app construct a
// Tray and attach .on('click') / .on('right-click') listeners, then asserts
// tray_click synthesises events that fire the listeners.

import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';
import {
  installTrayStubInMain,
  clickTrayInMain,
  uninstallTrayStubInMain,
} from '../../build/stubs/tray.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, '..', 'fixtures', 'raw-dev', 'main.js');

describe('T3.2 — electron_stub_tray + tray_click', () => {
  let electronApp;

  afterEach(async () => {
    if (electronApp) {
      try { await electronApp.evaluate(uninstallTrayStubInMain).catch(() => {}); } catch { /* ignore */ }
      try { await electronApp.close(); } catch { /* swallow */ }
      electronApp = undefined;
    }
  });

  test('Tray construction is captured and click events fire listeners', async () => {
    electronApp = await electron.launch({
      executablePath: electronBinary,
      args: [fixturePath],
    });
    // Ensure app.whenReady() has resolved before we touch Tray.
    await electronApp.firstWindow();

    const installResult = await electronApp.evaluate(installTrayStubInMain);
    expect(installResult.installed).toBe(true);

    // App constructs a Tray and attaches listeners.
    const setup = await electronApp.evaluate((electronModule) => {
      const { Tray, nativeImage } = electronModule;
      let clickCount = 0;
      let rightClickCount = 0;
      const img = nativeImage.createEmpty();
      const tray = new Tray(img);
      tray.on('click', () => { clickCount += 1; });
      tray.on('right-click', () => { rightClickCount += 1; });
      tray.setToolTip('hello');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      globalThis.__trayTestState = {
        getCounts: () => ({ click: clickCount, rightClick: rightClickCount }),
      };
      const rec = globalThis.__electromcpStubs.tray.instances[0];
      return {
        instanceCount: globalThis.__electromcpStubs.tray.instances.length,
        trayId: rec.id,
        tooltip: rec.tooltip,
        listenerCount: rec.listeners.length,
      };
    });
    expect(setup.instanceCount).toBe(1);
    expect(setup.trayId).toBe(1);
    expect(setup.tooltip).toBe('hello');
    expect(setup.listenerCount).toBe(2);

    // Synthesise click.
    const click = await electronApp.evaluate(clickTrayInMain, {
      trayId: setup.trayId,
      type: 'click',
    });
    expect(click.ok).toBe(true);
    expect(click.event).toBe('click');

    // And right-click.
    const rclick = await electronApp.evaluate(clickTrayInMain, {
      trayId: setup.trayId,
      type: 'right-click',
    });
    expect(rclick.ok).toBe(true);

    const counts = await electronApp.evaluate(() => globalThis.__trayTestState.getCounts());
    expect(counts.click).toBe(1);
    expect(counts.rightClick).toBe(1);
  });

  test('tray_click defaults to most-recent tray when no id given', async () => {
    electronApp = await electron.launch({
      executablePath: electronBinary,
      args: [fixturePath],
    });
    // Ensure app.whenReady() has resolved before we touch Tray.
    await electronApp.firstWindow();

    await electronApp.evaluate(installTrayStubInMain);
    await electronApp.evaluate((electronModule) => {
      const { Tray, nativeImage } = electronModule;
      const t1 = new Tray(nativeImage.createEmpty());
      const t2 = new Tray(nativeImage.createEmpty());
      let lastFired = null;
      t1.on('click', () => { lastFired = 't1'; });
      t2.on('click', () => { lastFired = 't2'; });
      globalThis.__trayMulti = { lastFired: () => lastFired };
    });

    const click = await electronApp.evaluate(clickTrayInMain, { trayId: 0, type: 'click' });
    expect(click.ok).toBe(true);
    // trayId 0 → defaults to most-recent (id=2).
    expect(click.trayId).toBe(2);
    const fired = await electronApp.evaluate(() => globalThis.__trayMulti.lastFired());
    expect(fired).toBe('t2');
  });

  test('tray_click reports unknown trayId cleanly', async () => {
    electronApp = await electron.launch({
      executablePath: electronBinary,
      args: [fixturePath],
    });
    // Ensure app.whenReady() has resolved before we touch Tray.
    await electronApp.firstWindow();

    await electronApp.evaluate(installTrayStubInMain);
    const click = await electronApp.evaluate(clickTrayInMain, { trayId: 999, type: 'click' });
    expect(click.ok).toBe(false);
    expect(click.reason).toMatch(/no tray/);
  });
});

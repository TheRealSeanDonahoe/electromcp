// T3.1 — Menu stub end-to-end test under real Electron.
//
// Launches the raw-dev fixture, installs the menu stub via electronApp.evaluate
// using the install/click functions from build/stubs/menu.js, then asserts the
// click handler fires when menu_click walks the registered tree.

import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';
import {
  installMenuStubInMain,
  clickMenuInMain,
  uninstallMenuStubInMain,
} from '../../build/stubs/menu.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, '..', 'fixtures', 'raw-dev', 'main.js');

describe('T3.1 — electron_stub_menu + menu_click', () => {
  let electronApp;

  afterEach(async () => {
    if (electronApp) {
      try {
        await electronApp.evaluate(uninstallMenuStubInMain).catch(() => {});
      } catch { /* ignore */ }
      try { await electronApp.close(); } catch { /* swallow */ }
      electronApp = undefined;
    }
  });

  test('install captures buildFromTemplate + setApplicationMenu calls', async () => {
    electronApp = await electron.launch({
      executablePath: electronBinary,
      args: [fixturePath],
    });
    await electronApp.firstWindow();

    const installResult = await electronApp.evaluate(installMenuStubInMain);
    expect(installResult.installed).toBe(true);
    expect(installResult.alreadyInstalled).toBe(false);

    // Build a menu template + register it via the (now stubbed) APIs.
    const trigger = await electronApp.evaluate(({ Menu }) => {
      let fileSaveFired = false;
      const template = [
        {
          label: 'File',
          submenu: [
            {
              label: 'Save',
              id: 'file.save',
              click: () => { fileSaveFired = true; },
            },
            { label: 'Quit', click: () => { /* no-op */ } },
          ],
        },
      ];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const g = globalThis;
      g.__menuTestState = { fileSaveFired: () => fileSaveFired };
      const menu = Menu.buildFromTemplate(template);
      Menu.setApplicationMenu(menu);
      return {
        treeCount: g.__electromcpStubs.menu.trees.length,
      };
    });
    expect(trigger.treeCount).toBe(1);

    // Walk + click "File > Save".
    const click = await electronApp.evaluate(clickMenuInMain, { path: 'File > Save' });
    expect(click.ok).toBe(true);
    expect(click.clicked).toBe(true);
    expect(click.matchedPath).toEqual(['File', 'Save']);
    expect(click.error).toBeNull();

    // Confirm the in-app callback ran.
    const fired = await electronApp.evaluate(() => globalThis.__menuTestState.fileSaveFired());
    expect(fired).toBe(true);
  });

  test('idempotent install returns alreadyInstalled:true on second call', async () => {
    electronApp = await electron.launch({
      executablePath: electronBinary,
      args: [fixturePath],
    });
    await electronApp.firstWindow();

    const r1 = await electronApp.evaluate(installMenuStubInMain);
    const r2 = await electronApp.evaluate(installMenuStubInMain);
    expect(r1.installed).toBe(true);
    expect(r2.installed).toBe(false);
    expect(r2.alreadyInstalled).toBe(true);
  });

  test('menu_click reports unmatched paths cleanly', async () => {
    electronApp = await electron.launch({
      executablePath: electronBinary,
      args: [fixturePath],
    });
    await electronApp.firstWindow();

    await electronApp.evaluate(installMenuStubInMain);
    await electronApp.evaluate(({ Menu }) => {
      const tpl = [{ label: 'View', submenu: [{ label: 'Reload', click: () => {} }] }];
      Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
    });

    const click = await electronApp.evaluate(clickMenuInMain, { path: 'File > Save' });
    expect(click.ok).toBe(false);
    expect(click.clicked).toBe(false);
    expect(click.reason).toMatch(/not found/);
  });

  test('menu_click before install returns reason "not installed"', async () => {
    electronApp = await electron.launch({
      executablePath: electronBinary,
      args: [fixturePath],
    });
    await electronApp.firstWindow();

    const click = await electronApp.evaluate(clickMenuInMain, { path: 'File > Save' });
    expect(click.ok).toBe(false);
    expect(click.reason).toMatch(/not installed/);
  });
});

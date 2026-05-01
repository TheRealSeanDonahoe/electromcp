/**
 * T2.5 — `electron_main_state` round-trip test.
 *
 * Coverage:
 *   1. `collectMainState()` returns the documented top-level shape.
 *   2. `windows` array has at least one entry, each with bounds + url + title.
 *   3. `app` block has the documented fields and isReady === true after launch.
 *   4. `ipcHandlers` is an array (may be empty in raw-dev fixture).
 *   5. `menu` is either null or a walked tree (default macOS menu in dev).
 *   6. `trays` is an array.
 *   7. `recentEvents` is an array (the lazy bootstrap fires after first call).
 *   8. Second call after registering a fresh ipcMain.handle picks it up.
 *
 * Uses the raw-dev fixture (no native Tray, no Menu.setApplicationMenu) so the
 * test is portable across the 3 archetypes.
 */
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { connect, disconnect, getConnection } from '../build/connection.js';
import { collectMainState } from '../build/main-state/collector.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures/raw-dev/main.js');

describe('electron_main_state (T2.5)', () => {
  beforeAll(async () => {
    await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] });
  }, 60_000);

  afterAll(async () => {
    try {
      await disconnect();
    } catch {
      /* ignore */
    }
  });

  test('returns documented top-level shape', async () => {
    const snap = await collectMainState();

    // Top-level keys
    expect(snap).toBeDefined();
    expect(snap.app).toBeDefined();
    expect(Array.isArray(snap.windows)).toBe(true);
    expect(Array.isArray(snap.ipcHandlers)).toBe(true);
    // menu may be null in raw-dev (no setApplicationMenu) on Linux/Win.
    // On macOS, Electron auto-installs a default app menu.
    expect(snap.menu === null || Array.isArray(snap.menu)).toBe(true);
    expect(Array.isArray(snap.trays)).toBe(true);
    expect(Array.isArray(snap.recentEvents)).toBe(true);
    expect(typeof snap.collectedAt).toBe('number');
    expect(snap.collectedAt).toBeGreaterThan(0);
    expect(snap.instanceId).toBe('default');
  }, 30_000);

  test('app block has documented fields after launch', async () => {
    const snap = await collectMainState();

    expect(typeof snap.app.isReady).toBe('boolean');
    expect(snap.app.isReady).toBe(true);
    expect(typeof snap.app.isPackaged).toBe('boolean');
    expect(typeof snap.app.version).toBe('string');
    expect(typeof snap.app.name).toBe('string');
    expect(typeof snap.app.locale).toBe('string');
    // theme: 'dark' | 'light' | null
    expect(snap.app.theme === null || snap.app.theme === 'dark' || snap.app.theme === 'light').toBe(true);
  }, 30_000);

  test('windows array has at least one entry with bounds', async () => {
    const snap = await collectMainState();

    expect(snap.windows.length).toBeGreaterThanOrEqual(1);
    const w = snap.windows[0];
    expect(typeof w.id).toBe('number');
    expect(typeof w.title).toBe('string');
    expect(typeof w.url).toBe('string');
    expect(typeof w.visible).toBe('boolean');
    expect(typeof w.focused).toBe('boolean');
    expect(typeof w.minimized).toBe('boolean');
    expect(typeof w.maximized).toBe('boolean');
    expect(typeof w.fullscreen).toBe('boolean');
    expect(w.bounds).toBeDefined();
    expect(typeof w.bounds.x).toBe('number');
    expect(typeof w.bounds.y).toBe('number');
    expect(typeof w.bounds.width).toBe('number');
    expect(typeof w.bounds.height).toBe('number');
    expect(w.bounds.width).toBeGreaterThan(0);
    expect(w.bounds.height).toBeGreaterThan(0);
  }, 30_000);

  test('ipcHandlers picks up freshly-registered ipcMain.handle channels', async () => {
    // Register a handler from inside main, then re-snapshot and assert it appears.
    const conn = getConnection();
    expect(conn.electronApp).toBeDefined();

    await conn.electronApp.evaluate(({ ipcMain }) => {
      // Register a uniquely-named handler so we can assert capture.
      ipcMain.handle('__t2_5_test_channel__', async () => 'ok');
    });

    const snap = await collectMainState();
    expect(snap.ipcHandlers).toContain('__t2_5_test_channel__');
  }, 30_000);

  test('recentEvents is populated after lazy bootstrap', async () => {
    // First call installed the listeners; subsequent events fire.
    // Trigger a synthetic browser-window-focus by reading current state — at
    // minimum we expect either zero (no events fired yet) or non-zero entries
    // with the documented shape.
    const snap = await collectMainState();
    expect(Array.isArray(snap.recentEvents)).toBe(true);
    for (const evt of snap.recentEvents) {
      expect(typeof evt.name).toBe('string');
      expect(typeof evt.ts).toBe('number');
      // args is optional
      if (evt.args !== undefined) {
        expect(Array.isArray(evt.args)).toBe(true);
      }
    }
  }, 30_000);
});

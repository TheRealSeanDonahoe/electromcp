/**
 * M7 — BrowserView CDP shim round-trip test.
 *
 * Validates the workaround for electron#39507 (Playwright `_electron` may
 * not surface `BrowserView` instances). The shim connects to Chromium's
 * `--remote-debugging-port` (resolved via the main-process userData dir's
 * `DevToolsActivePort` file) and enumerates ALL renderer-class CDP targets
 * — BrowserWindows AND BrowserViews — so the caller can pick by title/url
 * regardless of whether the underlying Playwright/Electron pair patches
 * #39507. See src/browserview/cdp.ts → listBrowserViews JSDoc for the full
 * filter rationale.
 *
 * PLATFORM CONSTRAINT (documented per W8-B brief):
 *   `BrowserView` is supported on darwin, linux, and win32 — there is no
 *   macOS-only restriction. The fixture also runs in CI (GitHub Actions
 *   ubuntu) provided AppArmor unconfined is configured (handled by
 *   src/apparmor.ts). No conditional skip is required.
 *
 *   If a future Electron version deprecates BrowserView (the Electron team
 *   has signalled WebContentsView as the replacement), this whole suite
 *   will start failing — that's the right signal: the shim becomes obsolete
 *   and the tools should be re-pointed at WebContentsView.
 */

import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { connect, disconnect, getConnectionLive } from '../build/connection.js';
import {
  listBrowserViews,
  evaluateInBrowserView,
  screenshotBrowserView,
  _resetBrowserViewCdpClient,
} from '../build/browserview/cdp.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures/browserview-app/main.js');

describe('BrowserView CDP shim (M7)', () => {
  let conn;
  let bvId;

  beforeAll(async () => {
    conn = await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
      // BrowserView shim resolves the DevTools port via DevToolsActivePort,
      // which only exists when Chromium is started with --remote-debugging-port.
      // As of v2.0 ElectroMCP only adds that flag when explicitly opted in.
      enableRemoteDebugging: true,
    });
    // Touch the live connection so getConnectionLive's reconnect path is
    // primed (mirrors how production callers use the shim).
    await getConnectionLive();
    // Wait for the BV target to appear in the CDP target list — the
    // fixture's `view.webContents.loadURL(BV_HTML)` is async and races
    // against this beforeAll on a busy CI box. Poll up to 5s for the
    // BV-Title page target to register.
    const start = Date.now();
    while (Date.now() - start < 5000) {
      const targets = await listBrowserViews(conn.electronApp).catch(() => []);
      const found = targets.find((t) => t.title === 'BV-Title' || /BV-Body/.test(t.url));
      if (found) break;
      await new Promise((r) => setTimeout(r, 100));
    }
  }, 60_000);

  afterAll(async () => {
    if (conn?.electronApp) {
      try { await _resetBrowserViewCdpClient(conn.electronApp); } catch { /* ignore */ }
    }
    try { await disconnect(); } catch { /* ignore */ }
  });

  test('listBrowserViews surfaces the BV target with the expected title', async () => {
    const targets = await listBrowserViews(conn.electronApp);
    expect(Array.isArray(targets)).toBe(true);
    // We expect BOTH BrowserWindow AND BrowserView targets in the list —
    // see the docstring on listBrowserViews for why we don't filter out the
    // BW. The match below pins on the BV's distinctive title.
    const bv = targets.find((t) => t.title === 'BV-Title' || /BV-Body/.test(t.url));
    expect(bv).toBeDefined();
    expect(typeof bv.id).toBe('string');
    expect(bv.id.length).toBeGreaterThan(0);
    bvId = bv.id;
  }, 30_000);

  test('evaluateInBrowserView reads DOM text from inside the BV', async () => {
    expect(bvId).toBeDefined();
    const result = await evaluateInBrowserView(
      conn.electronApp,
      bvId,
      'document.querySelector("h1").textContent',
    );
    expect(result).toBe('BV-Body');
  }, 30_000);

  test('screenshotBrowserView returns a PNG-magic base64 string', async () => {
    expect(bvId).toBeDefined();
    const png = await screenshotBrowserView(conn.electronApp, bvId);
    expect(typeof png).toBe('string');
    // PNG header is 89 50 4E 47 -> base64 starts "iVBORw0K". Tolerate any
    // suffix after the magic; CDP returns clean base64 (no data: prefix).
    expect(png.startsWith('iVBORw0')).toBe(true);
  }, 30_000);
});

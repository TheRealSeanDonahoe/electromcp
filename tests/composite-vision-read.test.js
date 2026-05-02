/**
 * Track 3 — `app_vision_read` composite tool round-trip test.
 *
 * Coverage:
 *   1. Composite returns documented shape: { summary, screenshot, a11y, mainStateHighlights }.
 *   2. Serialized payload stays under the 15kb token-budget guard for the small fixture.
 *   3. The a11y snapshot is the active window's tree only (not all windows merged).
 *
 * Drives the existing `tests/fixtures/app/main.js` Electron fixture directly via
 * `playwright._electron.launch`, then calls the pure resolver from
 * `build/tools/composite.js`. No connection registry is needed for this leg —
 * keeps the test isolated from other suites' global state.
 */
import { _electron as electron } from 'playwright';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe('app_vision_read composite', () => {
  let app;
  let resolveVisionRead;

  beforeAll(async () => {
    app = await electron.launch({
      args: [path.join(__dirname, 'fixtures/app/main.js')],
    });
    // Wait for first window to be ready (so a11y has something to read).
    const win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded').catch(() => undefined);

    ({ resolveVisionRead } = await import('../build/tools/composite.js'));
  }, 60_000);

  afterAll(async () => {
    try {
      await app?.close();
    } catch {
      /* ignore */
    }
  });

  test('returns app summary, screenshot, a11y snapshot, and main-state highlights in one call', async () => {
    const result = await resolveVisionRead({ electronApp: app });

    expect(result).toMatchObject({
      summary: expect.objectContaining({
        windowCount: expect.any(Number),
        locale: expect.any(String),
        isReady: true,
        theme: expect.any(String),
      }),
      // PNG signature begins 0x89 0x50 0x4E 0x47 — base64 starts with 'iVBORw0K'.
      screenshot: expect.stringMatching(/^iVBORw0K/),
      a11y: expect.any(Object),
      mainStateHighlights: expect.objectContaining({
        windowTitles: expect.any(Array),
        ipcHandlerCount: expect.any(Number),
        menuTopLevel: expect.any(Array),
      }),
    });

    expect(result.summary.windowCount).toBeGreaterThanOrEqual(1);
    expect(result.mainStateHighlights.windowTitles.length).toBeGreaterThanOrEqual(1);
  }, 30_000);

  test('returns under 15kb for a typical small app (token budget guard)', async () => {
    const result = await resolveVisionRead({ electronApp: app });
    const serialized = JSON.stringify(result);
    expect(serialized.length).toBeLessThan(15000);
  }, 30_000);

  test('a11y snapshot is the active-window tree only (single root, not multi-window)', async () => {
    const result = await resolveVisionRead({ electronApp: app });
    expect(result.a11y).toBeDefined();
    expect(result.a11y).not.toBeNull();
    // The composite returns a single active-window snapshot — NOT an array of
    // windows. Shape is normalised: kind/snapshot/root.children.
    expect(Array.isArray(result.a11y)).toBe(false);
    expect(result.a11y.kind).toBe('aria');
    expect(typeof result.a11y.snapshot).toBe('string');
    expect(result.a11y.root).toBeDefined();
    expect(Array.isArray(result.a11y.root.children)).toBe(true);
  }, 30_000);
});

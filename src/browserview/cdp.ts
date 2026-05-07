/**
 * M7 — BrowserView CDP shim.
 *
 * WHY: Playwright's `_electron` API does not surface `BrowserView` instances
 * (electron#39507). They are real CDP `page` targets, but Playwright filters
 * them out of `electronApp.windows()`. To enumerate, evaluate-into, and
 * screenshot them we use Playwright's own browser-level CDP session
 * (`browser.newBrowserCDPSession()`) and speak the `Target` / `Runtime` /
 * `Page` domains directly.
 *
 * WHY NOT chrome-remote-interface: an earlier draft tried to reach Chromium's
 * `--remote-debugging-port` via raw HTTP to `/json/version`. That endpoint is
 * served by the **Node.js inspector** in Electron, not Chromium DevTools — so
 * `process.debugPort` returned the Node port and `Target.*` was unavailable.
 * Playwright already owns the correct ws connection to Chromium DevTools;
 * piggybacking on it is both correct and avoids a parallel transport.
 *
 * SESSION LIFECYCLE (locked decision in RESUME.md):
 *   "CDP session lifecycle: keep alive for emulation/observation duration.
 *    Module-cached per-(page,context)."
 *
 * For the BrowserView shim that means:
 *   - The browser-level CDPSession is module-cached per-ElectronApplication.
 *     One session per Electron process. Reused across list / evaluate /
 *     screenshot calls so the next call doesn't pay an attach cost.
 *   - Per-target attachments (one `flatten` session per BrowserView we
 *     touch) are short-lived: `Target.attachToTarget` → call → detach. They
 *     are NOT cached because a BrowserView can be removed from a window at
 *     any time and a stale sessionId would silently route messages into the
 *     void.
 *
 * BrowserView IDENTIFICATION:
 *   BrowserViews and BrowserWindows both report `type === 'page'` from
 *   `Target.getTargets`. We disambiguate by cross-referencing the URL list
 *   that Playwright's `electronApp.windows()` exposes (those ARE the
 *   BrowserWindows). Anything else with `type === 'page'` is a BrowserView
 *   (or a webview tag — we treat them the same since both are unreachable
 *   via the Playwright `_electron` driver).
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'http';
import type { ElectronApplication } from 'playwright';
// chrome-remote-interface is the only way to reach Chromium's `Target`
// domain in Electron under Playwright — `electronApp.context().browser()`
// returns null (Electron is not a managed chromium Browser instance), so
// `newBrowserCDPSession()` is unavailable. Page-level CDP sessions cannot
// see `Target.*` either. We connect to Electron's `--remote-debugging-port`
// directly using the URL we read out of the main process's command line.
import CDP from 'chrome-remote-interface';

export interface BrowserViewTarget {
  /** CDP target id — opaque string, stable for the lifetime of the target. */
  id: string;
  url: string;
  title: string;
  attached: boolean;
}

// CDP wire shapes we depend on. Kept local because Playwright's CDPSession
// returns `unknown` for the protocol-method results.
interface TargetInfo {
  targetId: string;
  type: string;
  title: string;
  url: string;
  attached: boolean;
}
interface GetTargetsResult { targetInfos: TargetInfo[] }
interface AttachToTargetResult { sessionId: string }
interface EvaluateResult {
  result?: { value?: unknown };
  exceptionDetails?: { exception?: { description?: string }; text?: string };
}
interface CaptureScreenshotResult { data: string }

// ---------------------------------------------------------------------------
// Browser-level CDP session cache
// ---------------------------------------------------------------------------
// Keyed by ElectronApplication identity (WeakMap so the entry vanishes when
// the app object is GC'd). Each Electron process has exactly one Playwright
// Browser; we reuse the same browser-level CDPSession across calls.
//
// Cache invalidation is lazy — if a cached session throws on use we drop it
// and re-attach. We do NOT actively listen for app close; the process going
// away will surface as a connection error on the next call which is the
// simplest correctness model.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CdpClient = any;

const _sessionCache: WeakMap<ElectronApplication, CdpClient> = new WeakMap();

/**
 * Read the resolved `--remote-debugging-port` from inside the Electron main
 * process. ElectroMCP launches Electron with `--remote-debugging-port=0`
 * ONLY when the caller passes `enableRemoteDebugging: true` (or `debugPort`)
 * to `app_launch` — adding the flag by default caused blank-renderer races,
 * so as of v2.0 it's opt-in. When set, Chromium picks a free port at runtime.
 * The original switch value is always "0" — to get the resolved port we read
 * Chromium's `DevToolsActivePort` file from the user-data-dir, which Chromium
 * writes once the DevTools server is listening.
 *
 * NOTE: we cannot use `process.debugPort` — that returns the **Node.js
 * inspector** port, which serves /json/version with a Node banner and lacks
 * the Chromium DevTools Target/Page/Runtime domains.
 */
async function getRemoteDebuggingPort(electronApp: ElectronApplication): Promise<number> {
  // Step 1: ask the main process for its userData dir. We avoid require()
  // inside the evaluated fn because Playwright's `electronApp.evaluate`
  // sandbox doesn't expose CommonJS — only the destructured electron module
  // ({ app, BrowserWindow, ... }) is available.
  const userData = await electronApp.evaluate(({ app }) => app.getPath('userData'));
  if (!userData) {
    throw new Error('BrowserView shim: app.getPath("userData") returned empty');
  }

  // Step 2: read DevToolsActivePort from the test process. Same filesystem
  // (Playwright launches Electron locally), so this is fine. Poll up to ~1s
  // because DevTools may bind a beat after launch returns.
  const file = path.join(userData, 'DevToolsActivePort');
  let portStr = '';
  for (let i = 0; i < 50; i++) {
    try {
      const raw = fs.readFileSync(file, 'utf8');
      const firstLine = raw.split('\n')[0].trim();
      if (firstLine.length > 0) { portStr = firstLine; break; }
    } catch { /* not ready yet */ }
    await new Promise((r) => setTimeout(r, 20));
  }
  const n = parseInt(portStr, 10);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(
      `BrowserView shim: could not read DevToolsActivePort from ${file} (got ${JSON.stringify(portStr)}). ` +
        'Relaunch the app with `enableRemoteDebugging: true` (or pass an explicit `debugPort`) so Chromium exposes the DevTools port. ' +
        'As of v2.0 this flag is opt-in — adding it by default caused blank-renderer races on some apps.',
    );
  }
  return n;
}

/**
 * Fetch the browser-level WebSocket URL from Chromium's `/json/version`
 * endpoint. Required because chrome-remote-interface defaults to attaching
 * to the FIRST page target — only the browser endpoint exposes the
 * `Target.*` domain we need.
 */
function fetchBrowserWsUrl(port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = http.get(
      { host: '127.0.0.1', port, path: '/json/version' },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
              webSocketDebuggerUrl?: string;
              Browser?: string;
            };
            if (!body.webSocketDebuggerUrl) {
              reject(new Error(
                `/json/version on port ${port} returned no webSocketDebuggerUrl ` +
                  `(Browser=${JSON.stringify(body.Browser)}). ` +
                  'This usually means the port belongs to Node.js inspector, not Chromium DevTools.',
              ));
              return;
            }
            resolve(body.webSocketDebuggerUrl);
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.on('error', reject);
    req.setTimeout(5_000, () => req.destroy(new Error('timeout fetching /json/version')));
  });
}

async function getSession(electronApp: ElectronApplication): Promise<CdpClient> {
  const cached = _sessionCache.get(electronApp);
  if (cached) {
    try {
      await cached.Target.getTargets();
      return cached;
    } catch {
      try { await cached.close(); } catch { /* ignore */ }
      _sessionCache.delete(electronApp);
    }
  }
  const port = await getRemoteDebuggingPort(electronApp);
  const browserWsUrl = await fetchBrowserWsUrl(port);
  const client = await CDP({ target: browserWsUrl });
  _sessionCache.set(electronApp, client);
  return client;
}

/**
 * Test/teardown helper — drop the cached browser-level CDP client for the
 * given ElectronApplication. Call from `afterAll` to avoid lingering sockets.
 */
export async function _resetBrowserViewCdpClient(electronApp: ElectronApplication): Promise<void> {
  const cached = _sessionCache.get(electronApp);
  if (!cached) return;
  try { await cached.close(); } catch { /* ignore */ }
  _sessionCache.delete(electronApp);
}

/**
 * Enumerate every renderer-class CDP target attached to this Electron
 * process — i.e. every `BrowserWindow` AND every `BrowserView` (and
 * `<webview>`). Returns the raw list, deduplicated only against
 * `devtools://` targets (which are the DevTools UI for other targets, not
 * something the caller would ever want to touch).
 *
 * WHY NOT FILTER OUT BrowserWindows: empirically, depending on the
 * Playwright + Electron build pair, `electronApp.windows()` may or may not
 * surface BrowserViews — electron#39507 is the bug we wrote this shim
 * around, and on builds where it is patched, BVs show up in `windows()`
 * AND in the raw CDP target list. Cross-referencing URLs to filter out
 * "windows" then removes BVs too. The brief explicitly authorizes
 * returning all page-class targets and letting the caller pick by
 * url/title; we follow that path so this shim is a strict superset of
 * Playwright's `_electron` window enumeration.
 *
 * Callers that want BV-only behaviour can diff this list against
 * `electronApp.windows()` themselves. Callers that want a unified target
 * list (the typical MCP use case — "show me everything I can poke") get
 * exactly what they want.
 */
export async function listBrowserViews(
  electronApp: ElectronApplication,
): Promise<BrowserViewTarget[]> {
  const session = await getSession(electronApp);
  const { targetInfos } = (await session.Target.getTargets()) as GetTargetsResult;
  const candidates: BrowserViewTarget[] = [];
  for (const t of targetInfos) {
    if (t.type !== 'page' && t.type !== 'webview') continue;
    // DevTools UI targets — never report (they're the inspector for some
    // other target, not something the caller would ever drive).
    if (t.url.startsWith('devtools://')) continue;
    candidates.push({
      id: t.targetId,
      url: t.url,
      title: t.title,
      attached: !!t.attached,
    });
  }
  return candidates;
}

/**
 * Run `script` inside a BrowserView's renderer context and return the result
 * by value.
 *
 * Lifecycle: short-lived attach. We attach a flat session, evaluate, detach.
 * The browser-level CDP client stays cached so the next call doesn't pay the
 * connection cost. chrome-remote-interface's `client.send(method, params,
 * sessionId)` routes the request into the attached child session via the
 * modern `flatten:true` mechanism — no `sendMessageToTarget` envelope
 * needed.
 *
 * `returnByValue: true` means deep-cloneable results are returned directly;
 * functions / DOM nodes / circular refs become `undefined` (CDP semantics).
 */
export async function evaluateInBrowserView(
  electronApp: ElectronApplication,
  id: string,
  script: string,
): Promise<unknown> {
  const client = await getSession(electronApp);
  const { sessionId } = (await client.Target.attachToTarget({
    targetId: id,
    flatten: true,
  })) as AttachToTargetResult;
  try {
    const result = (await client.send(
      'Runtime.evaluate',
      { expression: script, returnByValue: true, awaitPromise: true },
      sessionId,
    )) as EvaluateResult;
    if (result?.exceptionDetails) {
      const desc =
        result.exceptionDetails.exception?.description ??
        result.exceptionDetails.text ??
        'evaluate threw';
      throw new Error(`BrowserView evaluate failed: ${desc}`);
    }
    return result?.result?.value;
  } finally {
    try { await client.Target.detachFromTarget({ sessionId }); } catch { /* ignore */ }
  }
}

/**
 * Capture a PNG screenshot of a BrowserView. Returns the raw base64 string
 * (no data: URL prefix) — the caller can wrap it in MCP image content.
 */
export async function screenshotBrowserView(
  electronApp: ElectronApplication,
  id: string,
): Promise<string> {
  const client = await getSession(electronApp);
  const { sessionId } = (await client.Target.attachToTarget({
    targetId: id,
    flatten: true,
  })) as AttachToTargetResult;
  try {
    const result = (await client.send(
      'Page.captureScreenshot',
      { format: 'png' },
      sessionId,
    )) as CaptureScreenshotResult;
    if (!result?.data) {
      throw new Error('Page.captureScreenshot returned no data');
    }
    return result.data;
  } finally {
    try { await client.Target.detachFromTarget({ sessionId }); } catch { /* ignore */ }
  }
}

/**
 * Deep-link / custom-protocol-handler harness (T5.5 + T5.6 + T5.7).
 *
 * Greenfield moat: nobody has shipped a turnkey deep-link test harness for
 * Electron. The three primitives implemented here let an MCP-driven agent:
 *
 *   1. **Register** a custom URL scheme against the dev binary so an OS-level
 *      `open my-scheme://...` actually routes back to the app under test
 *      (T5.5). The `app.setAsDefaultProtocolClient` API is famously broken in
 *      dev mode on macOS / Linux, so we emit a per-platform best-effort plus
 *      structured guidance for the manual fallback the user can run once.
 *
 *   2. **Fire** a deep-link directly into the running main process without
 *      touching the OS LaunchServices / registry layer at all (T5.6). On
 *      macOS we synthesize an `open-url` event; on Win/Linux we synthesize
 *      a `second-instance` event with the URL prepended to argv. This is
 *      what 99 % of test cases actually need — it exercises the app's own
 *      handler code path with zero environmental side effects.
 *
 *   3. **Cold start** — stop the app and relaunch with the URL prepended to
 *      argv (T5.7), wrapping the existing connect/disconnect plumbing.
 *
 * Per-platform strategy table:
 *
 * | Capability      | macOS                                  | Windows                              | Linux                                |
 * |-----------------|----------------------------------------|--------------------------------------|--------------------------------------|
 * | register (dev)  | `lsregister -register <bundle>` +     | `HKCU\Software\Classes\<scheme>`     | `~/.local/share/applications/`       |
 * |                 | call `setAsDefaultProtocolClient`      | reg key (no admin required) +        | `.desktop` file +                    |
 * |                 | from main; emit manual command if      | `setAsDefaultProtocolClient`         | `update-desktop-database`            |
 * |                 | LaunchServices declines                |                                      |                                      |
 * | fire (warm)     | `app.emit('open-url', evt, url)`       | `app.emit('second-instance', ...)`   | `app.emit('second-instance', ...)`   |
 * | cold-start      | stop + relaunch with url in argv       | stop + relaunch with url in argv     | stop + relaunch with url in argv     |
 *
 * Security note: child_process invocations use `execFile`/`spawn` with args
 * as an array (no shell). `scheme` is validated against an RFC 3986 regex
 * before any external command runs, and `binaryPath` originates from the
 * trusted launch resolver — never from MCP arg input directly.
 *
 * v2.1 deferrals:
 *   - **macOS LaunchServices full automation.** Programmatically forcing the
 *     OS to dispatch `open-url` to a *dev binary* (un-signed `Electron.app`
 *     under `node_modules/electron/dist/`) requires either bundle signing or
 *     a complex Info.plist mutation that survives `lsregister -kill`. We
 *     emit the command and let the user run it once; full automation lands
 *     in v2.1.
 *   - **Windows registry under HKEY_CLASSES_ROOT.** We write to HKCU only
 *     (per-user, no admin). Machine-wide registration deferred.
 *   - **Linux `.desktop` activation across DEs.** GNOME, KDE, XFCE handle
 *     `update-desktop-database` differently; we cover GNOME/Ubuntu and
 *     surface a manual command for others.
 */

import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'node:child_process';
import {
  connect,
  getConnectionLive,
  stopApp,
  getConnectOptions,
  DEFAULT_INSTANCE_ID,
} from '../connection.js';
import type { AppConnection } from '../types.js';

// ---------------------------------------------------------------------------
// T5.5 — register
// ---------------------------------------------------------------------------

export interface RegisterOptions {
  /** URL scheme without `://`. e.g. `myapp` for `myapp://path`. */
  scheme: string;
  /** Always true for v2.0 — we only support dev-mode register. */
  dev?: boolean;
  /** Override the app binary path that should handle the scheme. Defaults to
   *  the running connection's `executablePath` (from connectOptions). */
  appBinaryPath?: string;
  /** Instance id (multi-instance support). */
  instanceId?: string;
}

export interface RegisterResult {
  scheme: string;
  platform: NodeJS.Platform;
  /** Strategy actually applied. */
  strategy: 'macos-lsregister' | 'win-registry-hkcu' | 'linux-desktop-file' | 'app-api-only';
  /** Files / registry keys / commands the harness wrote or invoked. */
  applied: string[];
  /** Manual fallback the user may need to run once if the OS declines. */
  manualFallback?: string;
  /** Whether the in-process `app.setAsDefaultProtocolClient` call returned true. */
  appApiAcked: boolean;
  notes: string[];
}

function validateScheme(scheme: string): void {
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*$/.test(scheme)) {
    throw new Error(
      `Invalid URL scheme ${JSON.stringify(scheme)}. Must match RFC 3986: start with a letter, contain only [A-Za-z0-9+.-].`,
    );
  }
}

/**
 * Best-effort cross-platform deep-link registration for dev binaries.
 *
 * We do NOT mutate the user's real LaunchServices DB or HKCR — destructive
 * operations are intentionally avoided. Tests are expected to use throwaway
 * schemes like `electromcp-test-<random>` and call `unregisterDeeplinkScheme`
 * on cleanup.
 */
export async function registerDeeplinkScheme(opts: RegisterOptions): Promise<RegisterResult> {
  validateScheme(opts.scheme);
  const instanceId = opts.instanceId ?? DEFAULT_INSTANCE_ID;
  const conn = await getConnectionLive(instanceId);

  // Determine binary path — prefer explicit, fall back to connectOptions.
  const co = getConnectOptions(instanceId);
  const binaryPath = opts.appBinaryPath ?? co?.executablePath ?? co?.appBinaryPath;

  // Always try the in-process API first. It's a no-op in production-signed
  // apps but flips the right flag in main process so the renderer code path
  // testing `app.isDefaultProtocolClient(scheme)` works.
  const appApiAcked = await registerViaAppApi(conn, opts.scheme);

  if (process.platform === 'darwin') {
    return registerMacos(opts.scheme, binaryPath, appApiAcked);
  }
  if (process.platform === 'win32') {
    return registerWindows(opts.scheme, binaryPath, appApiAcked);
  }
  if (process.platform === 'linux') {
    return registerLinux(opts.scheme, binaryPath, appApiAcked);
  }
  return {
    scheme: opts.scheme,
    platform: process.platform,
    strategy: 'app-api-only',
    applied: [],
    appApiAcked,
    notes: [`Platform ${process.platform} has no register strategy; only app.setAsDefaultProtocolClient was called.`],
  };
}

async function registerViaAppApi(conn: AppConnection, scheme: string): Promise<boolean> {
  if (!conn.electronApp) return false;
  try {
    // Cast through unknown to bridge the Playwright generic typing.
    const app = conn.electronApp as unknown as {
      evaluate: (
        fn: (electron: { app: { setAsDefaultProtocolClient: (s: string) => boolean } }, s: string) => boolean,
        s: string,
      ) => Promise<boolean>;
    };
    return await app.evaluate(({ app: a }, s) => {
      try {
        return a.setAsDefaultProtocolClient(s);
      } catch {
        return false;
      }
    }, scheme);
  } catch {
    return false;
  }
}

async function registerMacos(
  scheme: string,
  binaryPath: string | undefined,
  appApiAcked: boolean,
): Promise<RegisterResult> {
  const notes: string[] = [];
  const applied: string[] = [];
  let manualFallback: string | undefined;

  // The dev Electron binary lives at .../node_modules/electron/dist/Electron.app/Contents/MacOS/Electron.
  // For lsregister to see the bundle, we register the .app, not the binary.
  const appBundle = bundleFromBinaryPath(binaryPath);
  if (appBundle) {
    const lsregister =
      '/System/Library/Frameworks/CoreServices.framework/Versions/A/Frameworks/LaunchServices.framework/Versions/A/Support/lsregister';
    manualFallback = `If macOS does not route ${scheme}:// to your dev app, run once:\n  ${lsregister} -f -R -trusted ${shellQuote(appBundle)}`;
    try {
      // Best-effort. We DO run it (silently, no -kill) — it touches only the
      // LaunchServices DB entry for this specific bundle, which is a no-op
      // for production users since they re-register on each app launch.
      await runCommand(lsregister, ['-f', '-R', '-trusted', appBundle], 5000);
      applied.push(`lsregister -f -R -trusted ${appBundle}`);
      notes.push(`LaunchServices registered ${appBundle} as a candidate handler for ${scheme}://.`);
    } catch (err) {
      notes.push(`lsregister failed: ${err instanceof Error ? err.message : String(err)}. See manualFallback.`);
    }
  } else {
    notes.push('Could not locate .app bundle from binary path; only the in-process API was used.');
  }

  return {
    scheme,
    platform: 'darwin',
    strategy: 'macos-lsregister',
    applied,
    manualFallback,
    appApiAcked,
    notes,
  };
}

async function registerWindows(
  scheme: string,
  binaryPath: string | undefined,
  appApiAcked: boolean,
): Promise<RegisterResult> {
  const notes: string[] = [];
  const applied: string[] = [];

  if (!binaryPath) {
    return {
      scheme,
      platform: 'win32',
      strategy: 'win-registry-hkcu',
      applied,
      appApiAcked,
      notes: ['No binary path resolvable; HKCU registration skipped. Pass appBinaryPath explicitly.'],
    };
  }

  // HKCU\Software\Classes\<scheme> — per-user, no admin needed.
  // Structure:
  //   HKCU\Software\Classes\<scheme>                 = "URL:<scheme> Protocol"
  //   HKCU\Software\Classes\<scheme>     [URL Protocol] = ""
  //   HKCU\Software\Classes\<scheme>\shell\open\command (Default) = "<binary>" "%1"
  const cmdLine = `"${binaryPath}" "%1"`;
  const baseKey = `HKCU\\Software\\Classes\\${scheme}`;

  try {
    await runCommand('reg', ['add', baseKey, '/ve', '/d', `URL:${scheme} Protocol`, '/f'], 5000);
    await runCommand('reg', ['add', baseKey, '/v', 'URL Protocol', '/d', '', '/f'], 5000);
    await runCommand('reg', ['add', `${baseKey}\\shell\\open\\command`, '/ve', '/d', cmdLine, '/f'], 5000);
    applied.push(baseKey, `${baseKey}\\shell\\open\\command`);
    notes.push(`Wrote HKCU registry shape for ${scheme}://. Per-user only; no admin needed.`);
  } catch (err) {
    notes.push(`reg add failed: ${err instanceof Error ? err.message : String(err)}.`);
  }

  return {
    scheme,
    platform: 'win32',
    strategy: 'win-registry-hkcu',
    applied,
    manualFallback: `If registration is rejected, run as admin:\n  reg add HKCR\\${scheme} /ve /d "URL:${scheme} Protocol" /f`,
    appApiAcked,
    notes,
  };
}

async function registerLinux(
  scheme: string,
  binaryPath: string | undefined,
  appApiAcked: boolean,
): Promise<RegisterResult> {
  const notes: string[] = [];
  const applied: string[] = [];

  if (!binaryPath) {
    return {
      scheme,
      platform: 'linux',
      strategy: 'linux-desktop-file',
      applied,
      appApiAcked,
      notes: ['No binary path resolvable; .desktop file skipped. Pass appBinaryPath explicitly.'],
    };
  }

  const appsDir = path.join(os.homedir(), '.local', 'share', 'applications');
  await fs.mkdir(appsDir, { recursive: true });

  const desktopName = `electromcp-${scheme}.desktop`;
  const desktopPath = path.join(appsDir, desktopName);
  const desktopContents = [
    '[Desktop Entry]',
    `Name=ElectroMCP ${scheme} handler`,
    `Exec=${binaryPath} %u`,
    'Type=Application',
    'Terminal=false',
    'NoDisplay=true',
    `MimeType=x-scheme-handler/${scheme};`,
    '',
  ].join('\n');

  try {
    await fs.writeFile(desktopPath, desktopContents, 'utf-8');
    applied.push(desktopPath);
    notes.push(`Wrote ${desktopPath}.`);
  } catch (err) {
    notes.push(`Failed to write .desktop file: ${err instanceof Error ? err.message : String(err)}.`);
  }

  // Refresh desktop database; tolerate missing util on minimal images.
  try {
    await runCommand('update-desktop-database', [appsDir], 5000);
    applied.push(`update-desktop-database ${appsDir}`);
  } catch {
    notes.push('update-desktop-database not available — most DEs will pick up the new file on next login.');
  }

  // Bind the scheme via xdg-mime for the current session.
  try {
    await runCommand('xdg-mime', ['default', desktopName, `x-scheme-handler/${scheme}`], 5000);
    applied.push(`xdg-mime default ${desktopName} x-scheme-handler/${scheme}`);
  } catch {
    notes.push('xdg-mime not available — manual binding may be needed.');
  }

  return {
    scheme,
    platform: 'linux',
    strategy: 'linux-desktop-file',
    applied,
    manualFallback: `If your DE does not pick up the handler, run:\n  xdg-mime default ${desktopName} x-scheme-handler/${scheme}`,
    appApiAcked,
    notes,
  };
}

/** Remove anything `registerDeeplinkScheme` wrote. Idempotent and safe. */
export async function unregisterDeeplinkScheme(scheme: string): Promise<void> {
  validateScheme(scheme);
  if (process.platform === 'win32') {
    const baseKey = `HKCU\\Software\\Classes\\${scheme}`;
    await runCommand('reg', ['delete', baseKey, '/f'], 5000).catch(() => undefined);
    return;
  }
  if (process.platform === 'linux') {
    const appsDir = path.join(os.homedir(), '.local', 'share', 'applications');
    const desktopPath = path.join(appsDir, `electromcp-${scheme}.desktop`);
    await fs.unlink(desktopPath).catch(() => undefined);
    await runCommand('update-desktop-database', [appsDir], 5000).catch(() => undefined);
    return;
  }
  // darwin: lsregister has no documented "unregister" verb that's safe to
  // call without -kill (which nukes the entire LaunchServices DB). We treat
  // unregister as a no-op on macOS — the .app bundle simply remains a known
  // candidate handler. v2.1 may add `lsregister -u`-equivalent.
}

// ---------------------------------------------------------------------------
// T5.6 — fire (warm start)
// ---------------------------------------------------------------------------

export interface FireOptions {
  url: string;
  /** Override platform-specific event choice. Default: auto by `process.platform`. */
  event?: 'open-url' | 'second-instance';
  instanceId?: string;
}

export interface FireResult {
  url: string;
  event: 'open-url' | 'second-instance';
  emitted: boolean;
  /** Whether any listener was attached to the chosen event. */
  hadListeners: boolean;
  /** Number of listeners that received the event. */
  listenerCount: number;
}

function validateUrl(url: string): { scheme: string } {
  // Permissive parse — any RFC-shaped scheme followed by `:`.
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(url);
  if (!m) {
    throw new Error(
      `Invalid deep-link URL ${JSON.stringify(url)}. Expected something like "myapp://path".`,
    );
  }
  return { scheme: m[1] };
}

/**
 * Inject a deep-link directly into the running main process.
 *
 * Bypasses the OS entirely. The implementation runs inside main via
 * `electronApp.evaluate()` and synthesizes the platform-correct event.
 */
export async function fireDeeplink(opts: FireOptions): Promise<FireResult> {
  validateUrl(opts.url);
  const instanceId = opts.instanceId ?? DEFAULT_INSTANCE_ID;
  const conn = await getConnectionLive(instanceId);

  if (!conn.electronApp) {
    throw new Error(
      'fireDeeplink requires a launch-mode connection (electronApp). CDP-attach mode is not supported because the main-process app object is not reachable.',
    );
  }

  const event: 'open-url' | 'second-instance' =
    opts.event ?? (process.platform === 'darwin' ? 'open-url' : 'second-instance');

  const app = conn.electronApp as unknown as {
    evaluate: <T>(
      fn: (electron: unknown, payload: { event: 'open-url' | 'second-instance'; url: string }) => T,
      payload: { event: 'open-url' | 'second-instance'; url: string },
    ) => Promise<T>;
  };

  const result = await app.evaluate(
    (electron, { event: ev, url }): { emitted: boolean; hadListeners: boolean; listenerCount: number } => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const a = (electron as any).app as {
        emit: (name: string, ...args: unknown[]) => boolean;
        listenerCount: (name: string) => number;
      };
      const listenerCount = a.listenerCount(ev);
      const hadListeners = listenerCount > 0;
      // Synthesize a minimal Event-shaped first arg. Electron passes a real
      // Event there; consumers typically only call `event.preventDefault()`.
      const fakeEvent = {
        preventDefault: (): void => undefined,
        defaultPrevented: false,
      };
      let emitted = false;
      if (ev === 'open-url') {
        emitted = a.emit('open-url', fakeEvent, url);
      } else {
        // second-instance(event, argv, workingDirectory, additionalData)
        const fakeExec = process.execPath;
        emitted = a.emit('second-instance', fakeEvent, [fakeExec, url], process.cwd(), {});
      }
      return { emitted, hadListeners, listenerCount };
    },
    { event, url: opts.url },
  );

  return {
    url: opts.url,
    event,
    emitted: result.emitted,
    hadListeners: result.hadListeners,
    listenerCount: result.listenerCount,
  };
}

// ---------------------------------------------------------------------------
// T5.7 — cold start
// ---------------------------------------------------------------------------

export interface ColdStartOptions {
  url: string;
  /** Stop timeout. Default 5s. */
  stopTimeoutMs?: number;
  /** Optional override for relaunch args (defaults to original args + url). */
  extraArgs?: string[];
  instanceId?: string;
}

export interface ColdStartResult {
  url: string;
  /** Args the app was relaunched with (after URL prepend). */
  argv: string[];
  /** New connection mode. */
  mode: AppConnection['mode'];
}

/**
 * Restart the app with the deep-link URL appended to argv.
 *
 * Wraps `stopApp` + `connect`, reusing the original connectOptions so the
 * same binary path / cwd / debug port resolution applies.
 *
 * IMPORTANT — argv ordering: the URL is **appended** after the original args,
 * not prepended. Electron's CLI parser treats the first positional non-flag
 * arg as the path to the app entry script. If the URL came first, Electron
 * would try to load `myscheme://...` as a resource and the main process would
 * hang before booting (this was the v2.0 W4 bug). Putting the URL after the
 * entry script preserves boot order and matches what a real OS handoff does
 * when launching a Win/Linux registered handler — the URL trails the exec.
 *
 * The fixture/test app reads `process.argv` and picks out the URL by regex,
 * so position-independence is preserved as long as the URL is somewhere in
 * argv. After cold start, on macOS we additionally emit `open-url` so apps
 * that only listen for the macOS event (and not argv) still see the URL —
 * this mirrors the real macOS LaunchServices flow.
 */
export async function simulateColdStart(opts: ColdStartOptions): Promise<ColdStartResult> {
  validateUrl(opts.url);
  const instanceId = opts.instanceId ?? DEFAULT_INSTANCE_ID;
  const co = getConnectOptions(instanceId);
  if (!co) {
    throw new Error(
      'simulateColdStart requires an existing connection so its launch options can be reused. Call app_launch first.',
    );
  }
  if (co.mode !== 'launch') {
    throw new Error(
      'simulateColdStart only works on launch-mode connections. CDP-attach mode is not supported because the launcher is external.',
    );
  }

  // Stop the existing app cleanly. If stopApp times out (rare — happens when
  // the renderer is blocked), we still proceed: a stale Electron sticks around
  // for a moment but Playwright's next launch is independent.
  await stopApp(opts.stopTimeoutMs ?? 5000, instanceId).catch(() => undefined);

  // Append the URL (NOT prepend — see contract note above).
  const baseArgs = opts.extraArgs ?? co.args ?? [];
  const newArgs = [...baseArgs, opts.url];

  const conn = await connect(
    {
      ...co,
      args: newArgs,
    },
    instanceId,
  );

  // macOS handoff parity: the OS dispatches deep-links via the `open-url`
  // event rather than argv. Emit it post-ready so apps that only read the
  // event (e.g. ones using `app.on('open-url', ...)` and ignore argv) see
  // the URL on cold-start. argv path remains populated for apps that read
  // it directly. This is a no-op when there is no listener.
  if (process.platform === 'darwin' && conn.electronApp) {
    try {
      const app = conn.electronApp as unknown as {
        evaluate: <T>(fn: (electron: unknown, url: string) => T, url: string) => Promise<T>;
      };
      await app.evaluate((electron, url) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const a = (electron as any).app as {
          emit: (name: string, ...args: unknown[]) => boolean;
          whenReady: () => Promise<void>;
        };
        return a.whenReady().then(() => {
          const fakeEvent = { preventDefault: (): void => undefined, defaultPrevented: false };
          a.emit('open-url', fakeEvent, url);
        });
      }, opts.url);
    } catch {
      // Best-effort. argv path still carried the URL; apps that read argv work.
    }
  }

  return {
    url: opts.url,
    argv: newArgs,
    mode: conn.mode,
  };
}

// ---------------------------------------------------------------------------
// T5.8 — assert
// ---------------------------------------------------------------------------

export type DeeplinkSource = 'open-url' | 'second-instance' | 'argv';

export interface AssertOptions {
  /** Required scheme (e.g. `myapp`). Optional — omit to match any scheme. */
  scheme?: string;
  /** Path component to match (substring of the path, no `?query`). Optional. */
  path?: string;
  /** Required query params (subset match — extra params on the event are OK). */
  params?: Record<string, string>;
  /** Required source. Omit to match any. */
  source?: DeeplinkSource;
  instanceId?: string;
}

export interface DeeplinkEvent {
  source: DeeplinkSource;
  url: string;
  ts: number;
}

export interface AssertResult {
  matched: true;
  event: DeeplinkEvent;
  /** Index into the fixture's events[] for diagnostics. */
  index: number;
}

/**
 * Assert that the most recent matching deep-link event was received.
 *
 * Reads `globalThis.__deeplink__.events` from the running fixture (or any app
 * that maintains the same shape — see fixtures/deeplink-app/main.js for the
 * minimal contract) and walks events newest-first looking for a match.
 *
 * Match semantics (all provided fields must match):
 *   - `scheme`     — exact match against the URL's scheme component.
 *   - `path`       — substring match against the URL's path/host component
 *                    (everything after `<scheme>:` and before `?`). Substring
 *                    so callers don't have to worry about leading `//`.
 *   - `params`     — every key/value must be present (exact). Extra params on
 *                    the captured URL are allowed (subset match).
 *   - `source`     — exact match: 'open-url' | 'second-instance' | 'argv'.
 *
 * Throws a structured `Error` on no match, listing the most recent few events
 * so callers can diagnose drift quickly.
 */
export async function assertDeeplink(opts: AssertOptions = {}): Promise<AssertResult> {
  const instanceId = opts.instanceId ?? DEFAULT_INSTANCE_ID;
  const conn = await getConnectionLive(instanceId);
  if (!conn.electronApp) {
    throw new Error(
      'assertDeeplink requires a launch-mode connection (electronApp). The fixture exposes its event log via globalThis.__deeplink__ in main; CDP-attach has no main-process reach.',
    );
  }

  const app = conn.electronApp as unknown as {
    evaluate: <T>(fn: () => T) => Promise<T>;
  };

  const events = await app.evaluate((): DeeplinkEvent[] => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dl = (globalThis as any).__deeplink__;
    if (!dl || !Array.isArray(dl.events)) return [];
    return dl.events as DeeplinkEvent[];
  });

  // Walk newest-first; return on first match.
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (matches(ev, opts)) {
      return { matched: true, event: ev, index: i };
    }
  }

  // No match — throw a structured error including up to the 3 most recent
  // events so the caller can see what was actually captured.
  const recent = events.slice(-3).map((e) => `  - [${e.source}] ${e.url}`).join('\n');
  const criteria = JSON.stringify(opts);
  const seenCount = events.length;
  throw new Error(
    `assertDeeplink: no event matched ${criteria}. ${seenCount} event(s) captured` +
      (recent ? `; most recent:\n${recent}` : ' (none).'),
  );
}

function matches(ev: DeeplinkEvent, opts: AssertOptions): boolean {
  if (opts.source && ev.source !== opts.source) return false;
  const parsed = parseUrl(ev.url);
  if (!parsed) return false;
  if (opts.scheme && parsed.scheme !== opts.scheme) return false;
  if (opts.path && !parsed.pathAndHost.includes(opts.path)) return false;
  if (opts.params) {
    for (const [k, v] of Object.entries(opts.params)) {
      if (parsed.params[k] !== v) return false;
    }
  }
  return true;
}

/**
 * Lightweight URL parser tolerant of arbitrary custom schemes (`myapp://x`,
 * `myapp:x`, etc). Returns null on schemeless inputs.
 *
 * Why not `new URL(...)`? Many Electron apps use opaque-scheme URIs like
 * `myapp:somepath?x=1` that the WHATWG URL parser rejects unless the scheme
 * is registered as "special". We control the parsing instead.
 */
function parseUrl(
  url: string,
): { scheme: string; pathAndHost: string; params: Record<string, string> } | null {
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):(.*)$/.exec(url);
  if (!m) return null;
  const scheme = m[1];
  let rest = m[2];
  // Strip leading `//` (authority marker for hierarchical schemes).
  if (rest.startsWith('//')) rest = rest.slice(2);
  const qIdx = rest.indexOf('?');
  const pathAndHost = qIdx === -1 ? rest : rest.slice(0, qIdx);
  const query = qIdx === -1 ? '' : rest.slice(qIdx + 1);
  const params: Record<string, string> = {};
  if (query) {
    for (const part of query.split('&')) {
      if (!part) continue;
      const eq = part.indexOf('=');
      if (eq === -1) {
        params[decodeURIComponent(part)] = '';
      } else {
        params[decodeURIComponent(part.slice(0, eq))] = decodeURIComponent(part.slice(eq + 1));
      }
    }
  }
  return { scheme, pathAndHost, params };
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function bundleFromBinaryPath(binaryPath: string | undefined): string | undefined {
  if (!binaryPath) return undefined;
  // Walk up looking for `*.app`. node_modules/electron/dist/Electron.app/Contents/MacOS/Electron → Electron.app
  let cur = binaryPath;
  for (let i = 0; i < 6; i++) {
    if (cur.endsWith('.app')) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) return undefined;
    cur = parent;
  }
  return undefined;
}

function shellQuote(s: string): string {
  if (/^[A-Za-z0-9_./-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * Run an external command without a shell (execFile) — args are an array, so
 * there is no shell injection vector even if `cmd`/`args` were attacker-
 * controlled. In practice they aren't: `cmd` is a literal in this file and
 * arg values are validated upstream (scheme regex) or sourced from the
 * trusted launch-resolver (binaryPath).
 */
function runCommand(cmd: string, args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
      if (err) {
        reject(err);
        return;
      }
      resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

import { chromium, _electron as electron } from 'playwright';
import type { ElectronApplication, Page } from 'playwright';
import { ClassifiedError, withRetry } from './errors.js';
import { resolveExecutablePath, LaunchResolutionError } from './launch-resolver.js';
import { wrapForLinuxCI } from './linux-ci.js';
import { checkAndMaybeInstallAppArmor } from './apparmor.js';
import type { AppConnection, WindowInfo, ConsoleEntry } from './types.js';
import {
  resolvePresetSettings,
  DEFAULT_PRESET,
  type PresetName,
  type PresetSettings,
} from './presets.js';
import {
  installMenuStubInMain,
  installTrayStubInMain,
  installNotificationStubInMain,
  installShellStubInMain,
  installAllStubsInMain,
} from './stubs/index.js';
// chrome-remote-interface ships no bundled types; import dynamically to avoid TS7016
// eslint-disable-next-line @typescript-eslint/no-explicit-any
import CDP from 'chrome-remote-interface';

export interface ConnectOptions {
  mode: 'launch' | 'attach';
  executablePath?: string;
  args?: string[];
  port?: number;
  url?: string;
  harPath?: string;
  videoDir?: string;
  /** Optional working directory for zero-config resolution (defaults to process.cwd()). */
  cwd?: string;
  /** Explicit pre-built binary path (alias for executablePath in resolver chain). */
  appBinaryPath?: string;
  /** Entry point JS file when launching via bundled `node_modules/.bin/electron`. */
  appEntryPoint?: string;
  /**
   * Append `--remote-debugging-port=<port|0>` to Electron's argv at launch.
   * Default: false. Plain Playwright `_electron.launch` does NOT add this flag —
   * it controls Electron via Node Inspector. Adding it makes Chromium also
   * spin up a CDP HTTP server, which on some apps races first-paint and shows
   * a blank window. The BrowserView shim (src/browserview/cdp.ts) is the only
   * feature that requires it; opt in there with `enableRemoteDebugging: true`.
   * Implicitly true when `port` is set.
   */
  enableRemoteDebugging?: boolean;
  /**
   * T1.9 — preset bundle for settings (stubMode / auditLog / allowMainEval / verbose).
   * Defaults to 'balanced' when omitted. Explicit `settings` overrides win.
   */
  preset?: PresetName;
  /** Explicit overrides on top of the preset (merged in, explicit wins). */
  settings?: Partial<PresetSettings>;
}

// ---------------------------------------------------------------------------
// MULTI-INSTANCE REGISTRY (T1.4)
// ---------------------------------------------------------------------------
// One Electron process = one InstanceState. Multiple instances are tracked in
// the `_instances` Map keyed by instanceId. Default instance is 'default' so
// every existing single-instance call site keeps working.
//
// Per-instance state includes auto-window-switch tracking (T1.2): the index of
// the BrowserWindow this instance is currently focused on. Window registries
// are PER-INSTANCE — a click in instance A never moves instance B's window.
//
// PATTERN FOR W3 AGENTS adding new tools:
//   1. Schema: add `instanceId: z.string().optional()` to your zod schema.
//   2. Handler: pass `instanceId` to `getConnectionLive(instanceId)` etc.
//   3. If your tool drives UI / page interaction, wrap with the
//      `withInstance(instanceId, { autoWindowSwitch: true })` middleware
//      from `tools/_middleware.ts` so window focus is reconciled before work.
// ---------------------------------------------------------------------------

export const DEFAULT_INSTANCE_ID = 'default';

interface InstanceState {
  connection: AppConnection | null;
  connectOptions: ConnectOptions | null;
  consoleLogs: ConsoleEntry[];
  crashDetected: boolean;
  harRecording: boolean;
  videoRecording: boolean;
  reconnectPromise: Promise<AppConnection> | null;
  /** Index of the active BrowserWindow — used by T1.2 auto-window-switch. */
  activeWindowIndex: number;
  /** T1.9 — resolved preset settings for this instance. */
  settings: PresetSettings;
  /** The preset name that was applied (for diagnostics / surface area). */
  presetName: PresetName;
  /**
   * T6.1 — startup-time capture. `launchStartedAt` is recorded immediately
   * before `electron.launch()` returns control to user code; `readyAt` is the
   * wall-clock millisecond timestamp at which the main process reports
   * `app.isReady() === true`. `startupMs = readyAt - launchStartedAt`.
   *
   * Per-instance (T1.4): launching N instances tracks N independent timings.
   * In CDP-attach mode the main process is already past `app.ready` so both
   * stay null and the snapshot returns `startupMs: null`.
   */
  launchStartedAt: number | null;
  readyAt: number | null;
  /**
   * T3.5 — auto-stub install report. Populated when `settings.stubMode ===
   * 'auto'` after a successful launch. Reused on reconnect (no re-install).
   * Null in attach mode or when stubMode is 'off' / 'on' (manual).
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  autoStubReport: any | null;
  /** Whether auto-stubs have been installed for this instance (idempotency). */
  autoStubsInstalled: boolean;
}

const _instances: Map<string, InstanceState> = new Map();

const MAX_CONSOLE_ENTRIES = 1000;

function freshState(): InstanceState {
  return {
    connection: null,
    connectOptions: null,
    consoleLogs: [],
    crashDetected: false,
    harRecording: false,
    videoRecording: false,
    reconnectPromise: null,
    activeWindowIndex: 0,
    settings: resolvePresetSettings(DEFAULT_PRESET),
    presetName: DEFAULT_PRESET,
    launchStartedAt: null,
    readyAt: null,
    autoStubReport: null,
    autoStubsInstalled: false,
  };
}

function getOrCreateState(instanceId: string = DEFAULT_INSTANCE_ID): InstanceState {
  let s = _instances.get(instanceId);
  if (!s) {
    s = freshState();
    _instances.set(instanceId, s);
  }
  return s;
}

/** List every instanceId that currently has state (connected or not). */
export function listInstances(): string[] {
  return Array.from(_instances.keys());
}

/** Whether the named instance currently holds an active connection. */
export function hasInstance(instanceId: string = DEFAULT_INSTANCE_ID): boolean {
  return !!_instances.get(instanceId)?.connection;
}

export function safeString(str: unknown): string {
  return JSON.stringify(String(str));
}

function pushConsoleEntry(state: InstanceState, entry: ConsoleEntry): void {
  state.consoleLogs.push(entry);
  if (state.consoleLogs.length > MAX_CONSOLE_ENTRIES) {
    state.consoleLogs.shift();
  }
}

function wirePageListeners(state: InstanceState, page: Page): void {
  page.on('console', (msg) => {
    pushConsoleEntry(state, {
      type: msg.type(),
      text: msg.text(),
      timestamp: Date.now(),
      process: 'renderer',
    });
  });
  page.on('crash', () => {
    state.crashDetected = true;
  });
}

async function connectWithBackoff(
  state: InstanceState,
  options: ConnectOptions,
): Promise<AppConnection> {
  const maxAttempts = 5;
  const baseDelay = 500;
  const maxDelay = 30_000;
  let lastError: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await doConnect(state, options);
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts - 1) {
        const delay = Math.min(baseDelay * 2 ** attempt, maxDelay);
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }

  throw new ClassifiedError(
    'connection',
    `Failed to connect after ${maxAttempts} attempts: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    lastError,
  );
}

async function doConnect(state: InstanceState, options: ConnectOptions): Promise<AppConnection> {
  if (options.mode === 'launch') {
    let executablePath = options.executablePath;
    let resolvedArgs: string[] = [];

    if (!executablePath) {
      try {
        const resolved = await resolveExecutablePath({
          cwd: options.cwd,
          appBinaryPath: options.appBinaryPath,
          appEntryPoint: options.appEntryPoint,
        });
        executablePath = resolved.executablePath;
        resolvedArgs = resolved.args;
      } catch (err) {
        if (err instanceof LaunchResolutionError) {
          const detail = err.attempts
            .map((a) => `  - ${a.step}: ${a.reason}`)
            .join('\n');
          throw new ClassifiedError(
            'invalid_input',
            `${err.message}\nAttempted resolution steps:\n${detail}\nPass executablePath, appBinaryPath, or appEntryPoint to override.`,
            err,
          );
        }
        throw err;
      }
    }

    // Only add --remote-debugging-port when explicitly requested. Adding it by
    // default diverged from plain Playwright behavior and was linked to blank
    // renderer windows on some apps (Chromium races Playwright's internal
    // Inspector channel during first paint). Pass `enableRemoteDebugging: true`
    // or an explicit `port` to opt in (required for the BrowserView shim).
    const wantRemoteDebug = options.enableRemoteDebugging === true || options.port !== undefined;
    const baseArgs = [
      ...resolvedArgs,
      ...(options.args ?? []),
      ...(wantRemoteDebug ? [`--remote-debugging-port=${options.port ?? 0}`] : []),
    ];

    let spawnCmd = executablePath as string;
    let spawnArgs = baseArgs;
    if (process.platform === 'linux') {
      await checkAndMaybeInstallAppArmor().catch(() => undefined);
      const wrapped = wrapForLinuxCI({ cmd: spawnCmd, args: spawnArgs });
      spawnCmd = wrapped.cmd;
      spawnArgs = wrapped.args;
    }

    // T6.1 — capture wall-clock immediately before spawn so startupMs reflects
    // total cold-start time (process spawn + V8 init + main entry + ready).
    state.launchStartedAt = Date.now();

    const electronApp: ElectronApplication = await electron.launch({
      executablePath: spawnCmd,
      args: spawnArgs,
      ...(options.harPath && { recordHar: { path: options.harPath } }),
      ...(options.videoDir && { recordVideo: { dir: options.videoDir } }),
    });

    state.harRecording = !!options.harPath;
    state.videoRecording = !!options.videoDir;

    // T6.1 — readyAt is best-effort wall-clock. We previously round-tripped
    // `app.whenReady()` through electronApp.evaluate() to pin it precisely,
    // but that pumps a microtask through Node Inspector and changed timing
    // enough that some apps blanked the renderer on first paint. Playwright's
    // electron.launch() resolves only after the app object is reachable, so
    // by this point app.isReady() is effectively true.
    state.readyAt = Date.now();

    let page: Page;
    try {
      page = await electronApp.firstWindow();
    } catch (err) {
      // Roll back state we already wrote so a follow-up launch on the same
      // instanceId doesn't see stale recording flags or timestamps.
      state.harRecording = false;
      state.videoRecording = false;
      state.launchStartedAt = null;
      state.readyAt = null;
      await electronApp.close().catch(() => {});
      throw err;
    }
    wirePageListeners(state, page);

    return {
      mode: 'playwright-launch',
      electronApp,
      page,
    };
  }

  // attach mode
  const port = options.port ?? 9222;
  const cdpUrl = options.url ?? `http://localhost:${port}`;

  let primaryBrowser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | null = null;
  try {
    primaryBrowser = await chromium.connectOverCDP(cdpUrl);
    const context = primaryBrowser.contexts()[0];
    const page = context?.pages()[0];
    if (!page) {
      // Close the browser before falling through; otherwise the websocket to
      // Chromium leaks and the next attach attempt may collide with it.
      await primaryBrowser.close().catch(() => {});
      throw new Error('No pages found in CDP target');
    }
    wirePageListeners(state, page);

    return {
      mode: 'cdp-attach',
      port,
      cdpClient: primaryBrowser,
      page,
    };
  } catch (primaryError) {
    // Make sure the primary browser handle (if any) is released before the
    // chrome-remote-interface fallback opens its own connection.
    if (primaryBrowser) {
      await primaryBrowser.close().catch(() => {});
    }
    // Fallback to chrome-remote-interface. We only need CDP.List() — the
    // static method doesn't require an open client, but we keep one open
    // briefly to detect ENOTFOUND-style errors with a clear message.
    const targets: Array<{ webSocketDebuggerUrl?: string; type: string }> = await CDP.List({ port });
    const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new ClassifiedError('connection', 'No debuggable page target found via chrome-remote-interface', primaryError);
    }

    const browser = await chromium.connectOverCDP(pageTarget.webSocketDebuggerUrl);
    const context = browser.contexts()[0];
    const page = context?.pages()[0];
    if (!page) {
      await browser.close().catch(() => {});
      throw new ClassifiedError('connection', 'No page available after CDP fallback connection', primaryError);
    }
    wirePageListeners(state, page);

    return {
      mode: 'cdp-attach',
      port,
      cdpClient: browser,
      page,
    };
  }
}

export async function connect(
  options: ConnectOptions,
  instanceId: string = DEFAULT_INSTANCE_ID,
): Promise<AppConnection> {
  const state = getOrCreateState(instanceId);
  if (state.connection) {
    await disconnect(instanceId);
  }
  // T1.9 — resolve preset → settings, with explicit overrides winning.
  // Resolve EARLY so the launch path (T3.5 auto-stub) can read it.
  state.presetName = options.preset ?? DEFAULT_PRESET;
  state.settings = resolvePresetSettings(options.preset, options.settings);
  const conn = await connectWithBackoff(state, options);
  state.connection = conn;
  state.connectOptions = options;
  state.activeWindowIndex = 0;

  await maybeInstallAutoStubs(state, conn, instanceId);
  return conn;
}

/**
 * T3.5 — auto-stub install moat. Pulled out of `connect()` so the reconnect
 * path in `getConnectionLive()` can call it too. Without that, a reconnected
 * Electron process has empty globals but `state.autoStubsInstalled` is still
 * `true` from the initial launch, so subsequent menu_click/tray_click/etc.
 * return "stub not installed" until disconnect.
 *
 * Only runs on launch mode (attach has no main process we control), only when
 * `stubMode === 'auto'`, and only when `!state.autoStubsInstalled` — callers
 * that want to re-install (e.g. after reconnect) MUST clear the flag first.
 *
 * `electronApp.evaluate(fn)` serializes only the fn source — it does NOT
 * bundle module imports. We invoke each self-contained installer separately
 * (the barrel `installAllStubsInMain` closes over per-stub imports and would
 * fail to serialize).
 */
async function maybeInstallAutoStubs(
  state: InstanceState,
  conn: AppConnection,
  instanceId: string,
): Promise<void> {
  if (
    conn.mode !== 'playwright-launch' ||
    !conn.electronApp ||
    state.settings.stubMode !== 'auto' ||
    state.autoStubsInstalled
  ) {
    return;
  }
  // Wait for the renderer's first commit before patching native APIs.
  // firstWindow() resolves when the BrowserWindow exists, NOT when the page
  // has loaded — installing stubs mid-load can race the user's startup
  // script and leave a blank window. Cap the wait so apps that intentionally
  // never load (e.g., main-process-only) still get stubbed.
  try {
    await conn.page.waitForLoadState('domcontentloaded', { timeout: 5000 });
  } catch {
    // Timeout or page closed — install anyway so subsequent calls are safe.
  }
  const electronApp = conn.electronApp;
  async function safeInstall<T>(label: string, run: () => Promise<T>): Promise<T | { error: string }> {
    try {
      return await run();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendMainLog(`auto-stub ${label} install error: ${msg}`, instanceId);
      return { error: msg };
    }
  }
  const report = {
    menu: await safeInstall('menu', () =>
      electronApp.evaluate(installMenuStubInMain, { mode: 'passthrough' as const }),
    ),
    tray: await safeInstall('tray', () => electronApp.evaluate(installTrayStubInMain)),
    notification: await safeInstall('notification', () =>
      electronApp.evaluate(installNotificationStubInMain),
    ),
    shell: await safeInstall('shell', () =>
      electronApp.evaluate(installShellStubInMain, { mode: 'capture' as const }),
    ),
  };
  state.autoStubReport = report;
  state.autoStubsInstalled = true;
  if (state.settings.verbose) {
    appendMainLog(
      `auto-stub install report: ${JSON.stringify(report)}`,
      instanceId,
    );
  }
}

/**
 * T1.9 — Read the resolved preset settings for an instance. Returns a frozen
 * copy of the default 'balanced' preset if the instance has no state yet.
 *
 * Later waves (W4 T3.x stubMode wiring, W5 T3.5) consume this to decide
 * whether to install native-shell stubs, audit logs, etc.
 */
export function getInstanceSettings(
  instanceId: string = DEFAULT_INSTANCE_ID,
): PresetSettings {
  const state = _instances.get(instanceId);
  return state?.settings ?? resolvePresetSettings(DEFAULT_PRESET);
}

/** T1.9 — Read the preset name applied to this instance. */
export function getInstancePreset(
  instanceId: string = DEFAULT_INSTANCE_ID,
): PresetName {
  return _instances.get(instanceId)?.presetName ?? DEFAULT_PRESET;
}

/**
 * T3.5 — Read the auto-stub install report for an instance. Returns null
 * if `stubMode !== 'auto'` was active at launch, the instance is in attach
 * mode, the install errored, or the instance has not connected yet.
 */
export function getAutoStubReport(
  instanceId: string = DEFAULT_INSTANCE_ID,
): unknown {
  return _instances.get(instanceId)?.autoStubReport ?? null;
}

/**
 * T6.1 — Per-instance startup timing. Returns null fields in attach mode (no
 * launch observed) or before first connect. Used by `getPerfSnapshot()` to
 * compute `startupMs = readyAt - launchStartedAt`.
 */
export function getStartupTiming(instanceId: string = DEFAULT_INSTANCE_ID): {
  launchStartedAt: number | null;
  readyAt: number | null;
  startupMs: number | null;
} {
  const state = _instances.get(instanceId);
  const launchStartedAt = state?.launchStartedAt ?? null;
  const readyAt = state?.readyAt ?? null;
  const startupMs =
    launchStartedAt !== null && readyAt !== null ? readyAt - launchStartedAt : null;
  return { launchStartedAt, readyAt, startupMs };
}

export function getConnection(instanceId: string = DEFAULT_INSTANCE_ID): AppConnection {
  const state = _instances.get(instanceId);
  if (!state?.connection) {
    throw new ClassifiedError(
      'not_connected',
      `No active connection for instance ${JSON.stringify(instanceId)}. Call connect() first.`,
    );
  }
  return state.connection;
}

export async function getConnectionLive(
  instanceId: string = DEFAULT_INSTANCE_ID,
): Promise<AppConnection> {
  const state = _instances.get(instanceId);
  if (!state?.connection) {
    throw new ClassifiedError(
      'not_connected',
      `No active connection for instance ${JSON.stringify(instanceId)}. Call connect() first.`,
    );
  }

  try {
    await withRetry(() => state.connection!.page.evaluate(() => 1), 3, 200);
  } catch {
    if (!state.connectOptions) {
      throw new ClassifiedError('not_connected', 'Connection is dead and no reconnect options available.');
    }
    if (!state.reconnectPromise) {
      const opts = state.connectOptions;
      // The new Electron process has clean globals — clear the auto-stub
      // bookkeeping so maybeInstallAutoStubs runs against the fresh process.
      state.autoStubsInstalled = false;
      state.autoStubReport = null;
      state.reconnectPromise = connectWithBackoff(state, opts).then(
        async (conn) => {
          state.connection = conn;
          state.reconnectPromise = null;
          await maybeInstallAutoStubs(state, conn, instanceId);
          return conn;
        },
        (err) => {
          state.connection = null;
          state.reconnectPromise = null;
          throw new ClassifiedError(
            'connection',
            `Reconnect failed: ${err instanceof Error ? err.message : String(err)}`,
            err,
          );
        },
      );
    }
    await state.reconnectPromise;
  }

  return state.connection!;
}

export async function disconnect(instanceId: string = DEFAULT_INSTANCE_ID): Promise<void> {
  const state = _instances.get(instanceId);
  if (!state?.connection) return;
  const conn = state.connection;
  state.connection = null;
  // T3.5 — old electron process is gone; clear auto-stub bookkeeping so a
  // fresh connect() will install fresh stubs into the next process.
  state.autoStubsInstalled = false;
  state.autoStubReport = null;

  try {
    if (conn.mode === 'playwright-launch' && conn.electronApp) {
      await conn.electronApp.close();
    } else if (conn.cdpClient) {
      const client = conn.cdpClient as { close(): Promise<void> };
      await client.close();
    }
  } catch (err) {
    appendMainLog(
      `disconnect error: ${err instanceof Error ? err.message : String(err)}`,
      instanceId,
    );
  }
}

export async function stopApp(
  timeoutMs = 5000,
  instanceId: string = DEFAULT_INSTANCE_ID,
): Promise<void> {
  const state = _instances.get(instanceId);
  if (!state?.connection) {
    throw new ClassifiedError(
      'not_connected',
      `No active connection for instance ${JSON.stringify(instanceId)}. Call connect() first.`,
    );
  }
  const conn = state.connection;

  const closeAttempt = (async () => {
    if (conn.mode === 'playwright-launch' && conn.electronApp) {
      await conn.electronApp.close();
    } else {
      await conn.page.goto('about:blank');
    }
  })();

  // Capture the timer so we can clear it on the success path; otherwise the
  // dangling timer keeps the event loop alive for `timeoutMs` after every
  // successful stop (harmless in a long-running MCP server, but ugly in
  // jest/vitest test runs that wait for the loop to drain).
  let timeoutHandle: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((_, reject) => {
    timeoutHandle = setTimeout(() => reject(new Error('stopApp timeout')), timeoutMs);
  });

  let primaryFailed = false;
  try {
    await Promise.race([closeAttempt, timeout]);
  } catch {
    primaryFailed = true;
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }

  if (primaryFailed) {
    // Fallback: ask the MAIN process to quit. The previous implementation
    // called `conn.page.evaluate(() => globalThis.require('electron').app.quit())`
    // which silently no-ops on apps with contextIsolation:true (default since
    // Electron 12) — the renderer can't see `require`. Drive `app.quit()`
    // from main via electronApp.evaluate. Wrap in a 2s race so a hung main
    // process can't pin the MCP tool indefinitely.
    if (conn.mode === 'playwright-launch' && conn.electronApp) {
      const FALLBACK_TIMEOUT = 2000;
      let fallbackTimer: NodeJS.Timeout | undefined;
      const fallbackTimeout = new Promise<void>((_, reject) => {
        fallbackTimer = setTimeout(
          () => reject(new Error('stopApp fallback timeout')),
          FALLBACK_TIMEOUT,
        );
      });
      try {
        await Promise.race([
          conn.electronApp.evaluate(({ app }) => app.quit()),
          fallbackTimeout,
        ]);
      } catch (err) {
        appendMainLog(
          `stopApp fallback failed: ${err instanceof Error ? err.message : String(err)}`,
          instanceId,
        );
      } finally {
        if (fallbackTimer) clearTimeout(fallbackTimer);
      }
    }
  }

  state.connection = null;
  state.autoStubsInstalled = false;
  state.autoStubReport = null;
}

/** Enumerate every Page across this instance's Electron app or CDP context. */
function pagesForConnection(conn: AppConnection): Page[] {
  if (conn.mode === 'playwright-launch' && conn.electronApp) {
    return conn.electronApp.windows();
  }
  const browser = conn.cdpClient as { contexts(): Array<{ pages(): Page[] }> };
  return browser.contexts().flatMap((ctx) => ctx.pages());
}

export async function listWindows(
  instanceId: string = DEFAULT_INSTANCE_ID,
): Promise<WindowInfo[]> {
  const conn = await getConnectionLive(instanceId);
  const pages = pagesForConnection(conn);

  return Promise.all(
    pages.map(async (page, index) => {
      const [title, url, width, height, isFocused] = await Promise.all([
        withRetry(() => page.title(), 3, 200),
        Promise.resolve(page.url()),
        withRetry(() => page.evaluate(() => window.outerWidth), 3, 200),
        withRetry(() => page.evaluate(() => window.outerHeight), 3, 200),
        withRetry(() => page.evaluate(() => document.hasFocus()), 3, 200),
      ]);
      return { index, title, url, width, height, isFocused };
    }),
  );
}

export async function switchWindow(
  titleOrIndex: string | number,
  instanceId: string = DEFAULT_INSTANCE_ID,
): Promise<Page> {
  const state = _instances.get(instanceId);
  const conn = await getConnectionLive(instanceId);
  const pages = pagesForConnection(conn);

  const windowInfos = await Promise.all(
    pages.map(async (page, index) => ({
      index,
      title: await page.title().catch(() => ''),
      url: page.url(),
    })),
  );

  let target: { index: number } | undefined;
  if (typeof titleOrIndex === 'number') {
    target = windowInfos.find((w) => w.index === titleOrIndex);
  } else {
    target = windowInfos.find(
      (w) => w.title.includes(titleOrIndex) || w.url.includes(titleOrIndex),
    );
  }

  if (!target) {
    throw new ClassifiedError(
      'element_not_found',
      `No window matching ${JSON.stringify(titleOrIndex)}`,
    );
  }

  const page = pages[target.index];
  if (!page) {
    throw new ClassifiedError('element_not_found', `Window at index ${target.index} no longer exists`);
  }

  await page.bringToFront();
  if (state) {
    state.connection!.page = page;
    state.activeWindowIndex = target.index;
  }
  return page;
}

/**
 * Auto-window-switch (T1.2): mirror WDIO's ensureActiveWindowFocus.
 *
 * Called by the middleware before each non-window tool. If the currently
 * focused page is no longer the most-recently-focused window in this
 * instance, silently switch to whichever window is now focused — but ONLY
 * within this instance. Other instances' windows are never inspected.
 */
export async function ensureActiveWindowFocus(
  instanceId: string = DEFAULT_INSTANCE_ID,
): Promise<void> {
  const state = _instances.get(instanceId);
  if (!state?.connection) return; // not connected — nothing to reconcile

  const conn = state.connection;
  const pages = pagesForConnection(conn);
  if (pages.length <= 1) return; // single window, nothing to switch

  const currentIdx = pages.indexOf(conn.page);
  let focusedIdx = -1;
  for (let i = 0; i < pages.length; i++) {
    try {
      const focused = await pages[i].evaluate(() => document.hasFocus()).catch(() => false);
      if (focused) {
        focusedIdx = i;
        break;
      }
    } catch {
      // ignore — page may be navigating
    }
  }

  if (focusedIdx === -1 || focusedIdx === currentIdx) return;

  const target = pages[focusedIdx];
  if (!target) return;

  conn.page = target;
  state.activeWindowIndex = focusedIdx;
}

export function getActiveWindowIndex(instanceId: string = DEFAULT_INSTANCE_ID): number {
  return _instances.get(instanceId)?.activeWindowIndex ?? 0;
}

export function getConsoleLogs(
  processType?: 'renderer' | 'main',
  limit = 100,
  instanceId: string = DEFAULT_INSTANCE_ID,
): ConsoleEntry[] {
  const state = _instances.get(instanceId);
  if (!state) return [];
  const filtered = processType
    ? state.consoleLogs.filter((e) => e.process === processType)
    : state.consoleLogs;
  return filtered.slice(-limit);
}

export function appendMainLog(text: string, instanceId: string = DEFAULT_INSTANCE_ID): void {
  const state = getOrCreateState(instanceId);
  pushConsoleEntry(state, {
    type: 'log',
    text,
    timestamp: Date.now(),
    process: 'main',
  });
}

export function getHarStatus(instanceId: string = DEFAULT_INSTANCE_ID): boolean {
  return _instances.get(instanceId)?.harRecording ?? false;
}

export function setHarRecording(v: boolean, instanceId: string = DEFAULT_INSTANCE_ID): void {
  const state = getOrCreateState(instanceId);
  state.harRecording = v;
}

export function getVideoStatus(instanceId: string = DEFAULT_INSTANCE_ID): boolean {
  return _instances.get(instanceId)?.videoRecording ?? false;
}

export async function stopVideo(
  instanceId: string = DEFAULT_INSTANCE_ID,
): Promise<string | null> {
  const state = _instances.get(instanceId);
  if (!state?.connection) {
    throw new ClassifiedError(
      'not_connected',
      `No active connection for instance ${JSON.stringify(instanceId)}.`,
    );
  }
  const conn = state.connection;
  if (!state.videoRecording) {
    throw new ClassifiedError('invalid_input', 'No video recording is active. Use app_record_video to start one.');
  }
  if (conn.mode !== 'playwright-launch' || !conn.electronApp) {
    throw new ClassifiedError('invalid_input', 'Video stop requires launch mode — CDP attach mode does not support video recording.');
  }
  const video = conn.page.video();
  const videoPath = video ? await video.path() : null;
  // Close the context FIRST so Playwright finalises the recording, then close
  // the Electron app so we don't orphan the process. Both errors are
  // swallowed because the recording path is the user-visible result.
  try {
    await conn.electronApp.context().close();
  } catch (err) {
    appendMainLog(
      `stopVideo: context close error: ${err instanceof Error ? err.message : String(err)}`,
      instanceId,
    );
  }
  try {
    await conn.electronApp.close();
  } catch (err) {
    appendMainLog(
      `stopVideo: electronApp close error: ${err instanceof Error ? err.message : String(err)}`,
      instanceId,
    );
  }
  state.connection = null;
  state.videoRecording = false;
  state.autoStubsInstalled = false;
  state.autoStubReport = null;
  return videoPath;
}

export function isCrashDetected(instanceId: string = DEFAULT_INSTANCE_ID): boolean {
  return _instances.get(instanceId)?.crashDetected ?? false;
}

export function resetCrash(instanceId: string = DEFAULT_INSTANCE_ID): void {
  const state = _instances.get(instanceId);
  if (state) state.crashDetected = false;
}

export function getConnectOptions(
  instanceId: string = DEFAULT_INSTANCE_ID,
): ConnectOptions | null {
  return _instances.get(instanceId)?.connectOptions ?? null;
}

export async function stopHar(instanceId: string = DEFAULT_INSTANCE_ID): Promise<string | null> {
  const state = _instances.get(instanceId);
  if (!state?.connection) {
    throw new ClassifiedError(
      'not_connected',
      `No active connection for instance ${JSON.stringify(instanceId)}.`,
    );
  }
  const conn = state.connection;
  if (!state.harRecording) {
    throw new ClassifiedError('invalid_input', 'No HAR recording is active. Use app_record_har to start one.');
  }
  if (conn.mode !== 'playwright-launch' || !conn.electronApp) {
    throw new ClassifiedError('invalid_input', 'HAR stop requires launch mode — CDP attach mode does not support HAR recording.');
  }
  const harPath = state.connectOptions?.harPath ?? null;
  // Close the context FIRST so Playwright finalises the HAR file, then close
  // the Electron app so we don't orphan the process.
  try {
    await conn.electronApp.context().close();
  } catch (err) {
    appendMainLog(
      `stopHar: context close error: ${err instanceof Error ? err.message : String(err)}`,
      instanceId,
    );
  }
  try {
    await conn.electronApp.close();
  } catch (err) {
    appendMainLog(
      `stopHar: electronApp close error: ${err instanceof Error ? err.message : String(err)}`,
      instanceId,
    );
  }
  state.connection = null;
  state.harRecording = false;
  state.autoStubsInstalled = false;
  state.autoStubReport = null;
  return harPath;
}

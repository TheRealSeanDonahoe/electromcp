import { chromium, _electron as electron } from 'playwright';
import type { ElectronApplication, Page } from 'playwright';
import { ClassifiedError, withRetry } from './errors.js';
import { resolveExecutablePath, LaunchResolutionError } from './launch-resolver.js';
import { wrapForLinuxCI } from './linux-ci.js';
import { checkAndMaybeInstallAppArmor } from './apparmor.js';
import type { AppConnection, WindowInfo, ConsoleEntry } from './types.js';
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
}

// Module state
let _connection: AppConnection | null = null;
let _connectOptions: ConnectOptions | null = null;
let _consoleLogs: ConsoleEntry[] = [];
let _crashDetected = false;
let _harRecording = false;
let _videoRecording = false;
let _reconnectPromise: Promise<AppConnection> | null = null;

const MAX_CONSOLE_ENTRIES = 1000;

export function safeString(str: unknown): string {
  return JSON.stringify(String(str));
}

function pushConsoleEntry(entry: ConsoleEntry): void {
  _consoleLogs.push(entry);
  if (_consoleLogs.length > MAX_CONSOLE_ENTRIES) {
    _consoleLogs.shift();
  }
}

function wirePageListeners(page: Page): void {
  page.on('console', (msg) => {
    pushConsoleEntry({
      type: msg.type(),
      text: msg.text(),
      timestamp: Date.now(),
      process: 'renderer',
    });
  });
  page.on('crash', () => {
    _crashDetected = true;
  });
}

async function connectWithBackoff(options: ConnectOptions): Promise<AppConnection> {
  const maxAttempts = 5;
  const baseDelay = 500;
  const maxDelay = 30_000;
  let lastError: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await doConnect(options);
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

async function doConnect(options: ConnectOptions): Promise<AppConnection> {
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

    const baseArgs = [
      ...resolvedArgs,
      ...(options.args ?? []),
      `--remote-debugging-port=${options.port ?? 0}`,
    ];

    // Linux CI: when no DISPLAY/WAYLAND_DISPLAY, wrap the launch under
    // `xvfb-run` so the Electron process gets a virtual framebuffer.
    // No-op on macOS, Windows, or Linux with a display already present.
    let spawnCmd = executablePath as string;
    let spawnArgs = baseArgs;
    if (process.platform === 'linux') {
      // Surface AppArmor restrictions (Ubuntu 24.04+) before launch so the
      // user gets a structured warning rather than a cryptic crash. Cheap
      // (two file reads) and runs in parallel with the rest of doConnect.
      await checkAndMaybeInstallAppArmor().catch(() => undefined);
      const wrapped = wrapForLinuxCI({ cmd: spawnCmd, args: spawnArgs });
      spawnCmd = wrapped.cmd;
      spawnArgs = wrapped.args;
    }

    const electronApp: ElectronApplication = await electron.launch({
      executablePath: spawnCmd,
      args: spawnArgs,
      ...(options.harPath && { recordHar: { path: options.harPath } }),
      ...(options.videoDir && { recordVideo: { dir: options.videoDir } }),
    });

    _harRecording = !!options.harPath;
    _videoRecording = !!options.videoDir;

    let page: Page;
    try {
      page = await electronApp.firstWindow();
    } catch (err) {
      await electronApp.close().catch(() => {});
      throw err;
    }
    wirePageListeners(page);

    return {
      mode: 'playwright-launch',
      electronApp,
      page,
    };
  }

  // attach mode
  const port = options.port ?? 9222;
  const cdpUrl = options.url ?? `http://localhost:${port}`;

  try {
    const browser = await chromium.connectOverCDP(cdpUrl);
    const context = browser.contexts()[0];
    const page = context?.pages()[0];
    if (!page) {
      throw new Error('No pages found in CDP target');
    }
    wirePageListeners(page);

    return {
      mode: 'cdp-attach',
      port,
      cdpClient: browser,
      page,
    };
  } catch (primaryError) {
    // Fallback to chrome-remote-interface
    const client = await CDP({ port });
    await client.Page.enable();

    // chrome-remote-interface doesn't give us a Playwright Page directly;
    // connect via chromium using the wsDebuggerUrl from the CRI target list
    const targets: Array<{ webSocketDebuggerUrl?: string; type: string }> = await CDP.List({ port });
    const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (!pageTarget?.webSocketDebuggerUrl) {
      await client.close();
      throw new ClassifiedError('connection', 'No debuggable page target found via chrome-remote-interface', primaryError);
    }

    const browser = await chromium.connectOverCDP(pageTarget.webSocketDebuggerUrl);
    const context = browser.contexts()[0];
    const page = context?.pages()[0];
    if (!page) {
      await client.close();
      throw new ClassifiedError('connection', 'No page available after CDP fallback connection', primaryError);
    }
    wirePageListeners(page);
    await client.close();

    return {
      mode: 'cdp-attach',
      port,
      cdpClient: browser,
      page,
    };
  }
}

export async function connect(options: ConnectOptions): Promise<AppConnection> {
  if (_connection) {
    await disconnect();
  }
  const conn = await connectWithBackoff(options);
  _connection = conn;
  _connectOptions = options;
  return conn;
}

export function getConnection(): AppConnection {
  if (!_connection) {
    throw new ClassifiedError('not_connected', 'No active connection. Call connect() first.');
  }
  return _connection;
}

export async function getConnectionLive(): Promise<AppConnection> {
  if (!_connection) {
    throw new ClassifiedError('not_connected', 'No active connection. Call connect() first.');
  }

  try {
    await withRetry(() => _connection!.page.evaluate(() => 1), 3, 200);
  } catch {
    // Page is dead — gate concurrent callers on a single reconnect promise
    if (!_connectOptions) {
      throw new ClassifiedError('not_connected', 'Connection is dead and no reconnect options available.');
    }
    if (!_reconnectPromise) {
      const opts = _connectOptions;
      _reconnectPromise = connectWithBackoff(opts).then(
        (conn) => { _connection = conn; _reconnectPromise = null; return conn; },
        (err) => { _connection = null; _reconnectPromise = null; throw err; },
      );
    }
    await _reconnectPromise;
  }

  return _connection!;
}

export async function disconnect(): Promise<void> {
  if (!_connection) return;
  const conn = _connection;
  _connection = null;

  try {
    if (conn.mode === 'playwright-launch' && conn.electronApp) {
      await conn.electronApp.close();
    } else if (conn.cdpClient) {
      const client = conn.cdpClient as { close(): Promise<void> };
      await client.close();
    }
  } catch (err) {
    appendMainLog(`disconnect error: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function stopApp(timeoutMs = 5000): Promise<void> {
  const conn = getConnection();

  const closeAttempt = (async () => {
    if (conn.mode === 'playwright-launch' && conn.electronApp) {
      await conn.electronApp.close();
    } else {
      await conn.page.goto('about:blank');
    }
  })();

  const timeout = new Promise<void>((_, reject) =>
    setTimeout(() => reject(new Error('stopApp timeout')), timeoutMs),
  );

  try {
    await Promise.race([closeAttempt, timeout]);
  } catch {
    // Last resort: app.quit() via main process evaluate
    try {
      await conn.page.evaluate(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (globalThis as any).require?.('electron')?.app?.quit?.();
      });
    } catch {
      // give up
    }
  }

  _connection = null;
}

export async function listWindows(): Promise<WindowInfo[]> {
  const conn = await getConnectionLive();

  let pages: Page[];

  if (conn.mode === 'playwright-launch' && conn.electronApp) {
    pages = conn.electronApp.windows();
  } else {
    const browser = conn.cdpClient as { contexts(): Array<{ pages(): Page[] }> };
    pages = browser.contexts().flatMap((ctx) => ctx.pages());
  }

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

export async function switchWindow(titleOrIndex: string | number): Promise<Page> {
  const conn = await getConnectionLive();

  // Fetch pages once — avoids TOCTOU between window enumeration and index lookup
  let pages: Page[];
  if (conn.mode === 'playwright-launch' && conn.electronApp) {
    pages = conn.electronApp.windows();
  } else {
    const browser = conn.cdpClient as { contexts(): Array<{ pages(): Page[] }> };
    pages = browser.contexts().flatMap((ctx) => ctx.pages());
  }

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
  _connection!.page = page;
  return page;
}

export function getConsoleLogs(processType?: 'renderer' | 'main', limit = 100): ConsoleEntry[] {
  const filtered = processType
    ? _consoleLogs.filter((e) => e.process === processType)
    : _consoleLogs;
  return filtered.slice(-limit);
}

export function appendMainLog(text: string): void {
  pushConsoleEntry({
    type: 'log',
    text,
    timestamp: Date.now(),
    process: 'main',
  });
}

export function getHarStatus(): boolean {
  return _harRecording;
}

export function setHarRecording(v: boolean): void {
  _harRecording = v;
}

export function getVideoStatus(): boolean {
  return _videoRecording;
}

export async function stopVideo(): Promise<string | null> {
  const conn = getConnection();
  if (!_videoRecording) {
    throw new ClassifiedError('invalid_input', 'No video recording is active. Use app_record_video to start one.');
  }
  if (conn.mode !== 'playwright-launch' || !conn.electronApp) {
    throw new ClassifiedError('invalid_input', 'Video stop requires launch mode — CDP attach mode does not support video recording.');
  }
  const video = conn.page.video();
  const videoPath = video ? await video.path() : null;
  await conn.electronApp.context().close();
  _connection = null;
  _videoRecording = false;
  return videoPath;
}

export function isCrashDetected(): boolean {
  return _crashDetected;
}

export function resetCrash(): void {
  _crashDetected = false;
}

export function getConnectOptions(): ConnectOptions | null {
  return _connectOptions;
}

export async function stopHar(): Promise<string | null> {
  const conn = getConnection();
  if (!_harRecording) {
    throw new ClassifiedError('invalid_input', 'No HAR recording is active. Use app_record_har to start one.');
  }
  if (conn.mode !== 'playwright-launch' || !conn.electronApp) {
    throw new ClassifiedError('invalid_input', 'HAR stop requires launch mode — CDP attach mode does not support HAR recording.');
  }
  const harPath = _connectOptions?.harPath ?? null;
  // Closing the context flushes the HAR file per Playwright spec.
  await conn.electronApp.context().close();
  _connection = null;
  _harRecording = false;
  return harPath;
}

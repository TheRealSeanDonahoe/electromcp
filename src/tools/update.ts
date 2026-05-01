/**
 * T5.1 + T5.2 — Auto-update simulation harness MCP tools.
 *
 * Tools:
 *   - app_update_server_start({ port?, version, channel?, files?, scenario? })
 *   - app_update_server_stop()
 *   - app_update_simulate({ event, info?, error?, progress? })
 *
 * Hook strategy: the simulation tool calls into the running app's main process
 * via `electronApp.evaluate()` and emits the named event on `autoUpdater`
 * (the singleton from `electron-updater` if available; otherwise the built-in
 * `electron.autoUpdater` Squirrel singleton). Listeners attached by the host
 * app receive the synthetic event payload and run their normal handlers — so
 * we can drive the full update lifecycle without ever shipping a real signed
 * build.
 */
import { z } from 'zod';
import { FakeUpdateServer, getServer, setServer } from '../harness/update-server.js';
import type { UpdateScenario, Channel, RequestLogEntry } from '../harness/update-server.js';
import {
  connect,
  disconnect,
  getConnection,
  getConnectOptions,
  DEFAULT_INSTANCE_ID,
} from '../connection.js';
import { ClassifiedError } from '../errors.js';
import { jsonResult, errorResult } from './_format.js';
import type { Telemetry } from '../telemetry.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

/**
 * Synthetic events we know how to emit. These map onto electron-updater's
 * documented event names (plus a couple of harness-only synthetics for
 * negative paths).
 */
export type UpdateEvent =
  | 'checking-for-update'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'download-progress'
  | 'downloaded'
  | 'error'
  | 'corrupt'
  | 'signature_mismatch'
  | 'partial_download'
  | 'rollback';

interface SimulatePayload {
  event: UpdateEvent;
  info?: Record<string, unknown>;
  error?: { message: string; code?: string };
  progress?: {
    percent?: number;
    transferred?: number;
    total?: number;
    bytesPerSecond?: number;
  };
}

/**
 * The simulate function runs in the main process via electronApp.evaluate().
 * Playwright's signature: `evaluate((electron, arg) => ...)` — `electron` is
 * the electron module, `arg` is the structured-cloned payload.
 *
 * It locates a usable `autoUpdater` (electron-updater preferred, falling back
 * to `electron.autoUpdater`) and emits the requested event with a sane
 * payload. Returns a small audit object so the MCP caller knows which surface
 * fired and how many listeners received it.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function simulateInMain(electron: any, payload: SimulatePayload): Promise<{
  surface: string | null;
  listeners: number;
  eventEmitted: string | null;
}> {
  const audit: { surface: string | null; listeners: number; eventEmitted: string | null } = {
    surface: null,
    listeners: 0,
    eventEmitted: null,
  };

  // Prefer electron-updater (the modern path). It's a CommonJS module the
  // host app declares as a dependency — main process has `require` available
  // even when called via electronApp.evaluate() because Playwright's
  // UtilityScript runs in the existing Node.js main-process context.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let updater: any = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const req = (globalThis as unknown as { require?: NodeJS.Require }).require;
    if (typeof req === 'function') {
      const mod = req('electron-updater');
      updater = mod && mod.autoUpdater ? mod.autoUpdater : null;
      if (updater) audit.surface = 'electron-updater';
    }
  } catch (_e) { /* not installed — fall through */ }

  // Fall back to Squirrel's built-in autoUpdater (always available on
  // macOS/Windows; throws on Linux when accessed).
  if (!updater) {
    try {
      updater = electron.autoUpdater || null;
      if (updater) audit.surface = 'electron.autoUpdater';
    } catch (_e) { /* ignore */ }
  }

  if (!updater) {
    throw new Error('No autoUpdater surface available — install electron-updater or run on a platform with Squirrel');
  }

  // Map harness synthetics → real event names + payloads.
  let eventName: string = payload.event;
  let args: unknown[] = [];
  switch (payload.event) {
    case 'checking-for-update':
      args = [];
      break;
    case 'available':
      eventName = 'update-available';
      args = [payload.info || { version: '0.0.0-fake', releaseDate: new Date().toISOString() }];
      break;
    case 'not-available':
      eventName = 'update-not-available';
      args = [payload.info || { version: '0.0.0-fake' }];
      break;
    case 'downloading':
    case 'download-progress':
      eventName = 'download-progress';
      args = [payload.progress || { percent: 50, transferred: 512, total: 1024, bytesPerSecond: 1024 }];
      break;
    case 'downloaded':
      eventName = 'update-downloaded';
      args = [payload.info || { version: '0.0.0-fake', releaseDate: new Date().toISOString() }];
      break;
    case 'error':
      eventName = 'error';
      args = [Object.assign(new Error((payload.error && payload.error.message) || 'simulated error'), payload.error || {})];
      break;
    case 'corrupt':
    case 'signature_mismatch': {
      const msg = payload.event === 'corrupt'
        ? 'sha512 checksum mismatch'
        : 'code signature mismatch';
      eventName = 'error';
      args = [Object.assign(new Error(msg), { code: payload.event.toUpperCase() })];
      break;
    }
    case 'partial_download':
      eventName = 'error';
      args = [Object.assign(new Error('partial download — connection closed'), { code: 'PARTIAL_DOWNLOAD' })];
      break;
    case 'rollback':
      // Synthetic — emit on a custom channel that recipes / hosts can opt into.
      eventName = 'rollback';
      args = [payload.info || { reason: 'manual-rollback', toVersion: '0.0.0-fake' }];
      break;
  }

  // Count listeners before emit so callers can detect "no one is listening".
  if (typeof updater.listenerCount === 'function') {
    audit.listeners = updater.listenerCount(eventName);
  } else if (typeof updater.listeners === 'function') {
    audit.listeners = updater.listeners(eventName).length;
  }

  // Stash on a global event log the host app can read for assertions
  // (used by T5.3 — app_update_assert_called).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as unknown as { __electromcpUpdateLog?: unknown[] };
  g.__electromcpUpdateLog = g.__electromcpUpdateLog || [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (g.__electromcpUpdateLog as any[]).push({
    event: eventName,
    at: Date.now(),
    args: args.map((a) => (a instanceof Error ? { __error: true, message: a.message, code: (a as { code?: string }).code } : a)),
  });

  if (typeof updater.emit !== 'function') {
    throw new Error('autoUpdater has no .emit() — host probably wraps it; cannot synthesize event');
  }
  updater.emit(eventName, ...args);
  audit.eventEmitted = eventName;
  return audit;
}

export function registerUpdateTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'app_update_server_start',
    [
      'Start the fake auto-update server (T5.1).',
      'Serves electron-updater latest.yml/latest-mac.yml/latest-linux.yml + Squirrel RELEASES + payload zips/nupkgs.',
      'Returns { port, url } — point your app\'s autoUpdater.setFeedURL at the url to test update flows.',
      'Scenarios: normal | corrupt | partial_download | signature_mismatch | unavailable.',
    ].join('\n'),
    {
      port: z.number().int().nonnegative().optional(),
      version: z.string(),
      channel: z.enum(['latest', 'beta', 'alpha']).optional(),
      files: z
        .array(
          z.object({
            filename: z.string(),
            // Payload is bytes — accept base64 to stay JSON-safe over MCP.
            payloadBase64: z.string().optional(),
          }),
        )
        .optional(),
      scenario: z
        .enum(['normal', 'corrupt', 'partial_download', 'signature_mismatch', 'unavailable'])
        .optional(),
      releaseDate: z.string().optional(),
      releaseNotes: z.string().optional(),
    },
    async (rawArgs) => {
      const args = rawArgs as {
        port?: number;
        version: string;
        channel?: Channel;
        files?: { filename: string; payloadBase64?: string }[];
        scenario?: UpdateScenario;
        releaseDate?: string;
        releaseNotes?: string;
      };
      try {
        if (getServer()) {
          throw new ClassifiedError(
            'invalid_input',
            'Update server already running — call app_update_server_stop first',
          );
        }
        const instance = new FakeUpdateServer();
        const started = await instance.start({
          port: args.port,
          version: args.version,
          channel: args.channel,
          scenario: args.scenario,
          releaseDate: args.releaseDate,
          releaseNotes: args.releaseNotes,
          files: args.files?.map((f) => ({
            filename: f.filename,
            payload: f.payloadBase64 ? Buffer.from(f.payloadBase64, 'base64') : undefined,
          })),
        });
        setServer(instance);
        return jsonResult({
          ...started,
          version: args.version,
          channel: args.channel ?? 'latest',
          scenario: instance.getScenario(),
          files: instance.getFiles(),
          latestYml: instance.renderLatestYml(),
          releases: instance.renderReleases(),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_update_server_stop',
    'Stop the fake update server started by app_update_server_start.',
    {},
    async (_args) => {
      try {
        const instance = getServer();
        if (!instance) {
          return jsonResult({ stopped: false, reason: 'no server running' });
        }
        await instance.stop();
        setServer(null);
        return jsonResult({ stopped: true });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_update_set_scenario',
    'Change the active scenario without restarting the server (normal | corrupt | partial_download | signature_mismatch | unavailable).',
    {
      scenario: z.enum(['normal', 'corrupt', 'partial_download', 'signature_mismatch', 'unavailable']),
    },
    async (rawArgs) => {
      const { scenario } = rawArgs as { scenario: UpdateScenario };
      try {
        const instance = getServer();
        if (!instance) {
          throw new ClassifiedError('invalid_input', 'No update server running — call app_update_server_start first');
        }
        instance.setScenario(scenario);
        return jsonResult({ scenario });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_update_assert_called',
    [
      'Assert the fake update server received an HTTP request matching the given criteria (T5.3).',
      'Reads the server\'s request log and filters by url substring, method, channel, header values, and minimum match count.',
      'Throws when fewer than `times` matches were found (default 1).',
      'Returns { matched, requests } on success.',
    ].join('\n'),
    {
      url: z.string().optional(),
      method: z.string().optional(),
      channel: z.string().optional(),
      headers: z.record(z.string()).optional(),
      times: z.number().int().nonnegative().optional(),
      instanceId: z.string().optional(),
    },
    async (rawArgs) => {
      const args = rawArgs as {
        url?: string;
        method?: string;
        channel?: string;
        headers?: Record<string, string>;
        times?: number;
        instanceId?: string;
      };
      try {
        const instance = getServer();
        if (!instance) {
          throw new ClassifiedError(
            'invalid_input',
            'No update server running — call app_update_server_start first',
          );
        }
        const log = instance.getRequestLog();
        const required = args.times ?? 1;
        const headerEntries = args.headers ? Object.entries(args.headers) : [];
        const matches: RequestLogEntry[] = log.filter((entry) => {
          if (args.url && !entry.url.includes(args.url) && !entry.path.includes(args.url)) {
            return false;
          }
          if (args.method && entry.method.toUpperCase() !== args.method.toUpperCase()) {
            return false;
          }
          if (args.channel && entry.channel.toLowerCase() !== args.channel.toLowerCase()) {
            return false;
          }
          for (const [k, v] of headerEntries) {
            const actual = entry.headers[k.toLowerCase()];
            if (actual === undefined || !actual.includes(v)) {
              return false;
            }
          }
          return true;
        });

        if (matches.length < required) {
          const criteria = JSON.stringify({
            url: args.url,
            method: args.method,
            channel: args.channel,
            headers: args.headers,
            times: required,
          });
          throw new ClassifiedError(
            'invalid_input',
            `app_update_assert_called: expected at least ${required} matching request(s) but found ${matches.length}. criteria=${criteria}. observed=${log.length} total request(s).`,
          );
        }
        return jsonResult({
          matched: matches.length,
          requests: matches,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_squirrel_simulate',
    [
      'Relaunch the connected app with a Squirrel.Windows lifecycle flag prepended to argv (T5.4).',
      'Events: firstrun | install | update | uninstall — flag becomes --squirrel-<event> on argv[0].',
      'Reuses the original app_launch options (executablePath, cwd, debug port, etc.).',
      'Returns { event, argv, mode }.',
    ].join('\n'),
    {
      event: z.enum(['firstrun', 'install', 'update', 'uninstall']),
      instanceId: z.string().optional(),
    },
    async (rawArgs) => {
      const args = rawArgs as {
        event: 'firstrun' | 'install' | 'update' | 'uninstall';
        instanceId?: string;
      };
      try {
        const instanceId = args.instanceId ?? DEFAULT_INSTANCE_ID;
        const co = getConnectOptions(instanceId);
        if (!co) {
          throw new ClassifiedError(
            'not_connected',
            'app_squirrel_simulate requires an existing connection so its launch options can be reused. Call app_launch first.',
          );
        }
        if (co.mode !== 'launch') {
          throw new ClassifiedError(
            'invalid_input',
            'app_squirrel_simulate only works on launch-mode connections. CDP-attach mode is not supported because the launcher is external.',
          );
        }

        const flag = `--squirrel-${args.event}`;
        // Prepend the squirrel flag — Squirrel passes it as the first argv after
        // the binary path, before any user args. Mirrors Squirrel.Windows boot.
        const baseArgs = co.args ?? [];
        const newArgs = [flag, ...baseArgs];

        // Stop the existing app cleanly. If the disconnect hangs we still
        // proceed: a stale Electron sticks around briefly but Playwright's
        // next launch is independent.
        await disconnect(instanceId).catch(() => undefined);

        const conn = await connect({ ...co, args: newArgs }, instanceId);
        return jsonResult({
          event: args.event,
          argv: newArgs,
          mode: conn.mode,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_update_simulate',
    [
      'Trigger an electron-updater event in the running app (T5.2).',
      'Hooks via electronApp.evaluate() and emits on the autoUpdater singleton.',
      'Events: checking-for-update | available | not-available | downloading | download-progress | downloaded | error | corrupt | signature_mismatch | partial_download | rollback.',
      'Synthetic events (corrupt/signature_mismatch/partial_download) emit as `error` with a tagged code.',
      'Falls back to electron.autoUpdater (Squirrel) if electron-updater is not installed.',
    ].join('\n'),
    {
      event: z.enum([
        'checking-for-update',
        'available',
        'not-available',
        'downloading',
        'download-progress',
        'downloaded',
        'error',
        'corrupt',
        'signature_mismatch',
        'partial_download',
        'rollback',
      ]),
      info: z.record(z.unknown()).optional(),
      error: z.object({ message: z.string(), code: z.string().optional() }).optional(),
      progress: z
        .object({
          percent: z.number().optional(),
          transferred: z.number().optional(),
          total: z.number().optional(),
          bytesPerSecond: z.number().optional(),
        })
        .optional(),
    },
    async (rawArgs) => {
      const args = rawArgs as SimulatePayload;
      try {
        const conn = getConnection();
        if (!conn.electronApp) {
          throw new ClassifiedError(
            'invalid_input',
            'app_update_simulate requires launch mode (electronApp) — CDP attach cannot evaluate in main process',
          );
        }
        const result = await conn.electronApp.evaluate(
          simulateInMain as unknown as Parameters<typeof conn.electronApp.evaluate>[0],
          args as unknown as Parameters<typeof conn.electronApp.evaluate>[1],
        );
        return jsonResult({ ...((result ?? {}) as Record<string, unknown>), event: args.event });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

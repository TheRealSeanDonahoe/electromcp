/**
 * T2.1 + T2.2 + T2.3 + T2.4 — Spectron-style sugar tools.
 *
 * Small main-process wrappers that mirror the Spectron API surface devs
 * already have muscle memory for. Every tool is multi-instance-safe (T1.4)
 * via the standard `instanceId` parameter and `runWithInstance` middleware.
 *
 * Tools registered here:
 *
 *   - electron_clipboard_read     (T2.1)  — clipboard.readText() in main
 *   - electron_clipboard_write    (T2.1)  — clipboard.writeText(text) in main
 *   - electron_shell_open_external(T2.2)  — shell.openExternal with stub modes:
 *                                             'capture' (default, no browser),
 *                                             'noop'    (silently swallow),
 *                                             'real'    (actually open).
 *                                           In 'capture' mode we install a tinyspy
 *                                           via the T1.1 substrate so subsequent
 *                                           recipe/test code can introspect calls.
 *   - electron_app_get_path       (T2.3)  — app.getPath(name). Validates `name`
 *                                           against Electron's allowed list before
 *                                           crossing the eval boundary.
 *   - electron_app_get_metrics    (T2.4)  — Spectron-style sugar. Returns
 *                                             { appMetrics, processMemoryInfo }.
 *
 * Decision on T2.4 vs. T6.1 (perf snapshot):
 *   `app_perf_snapshot` (T6.1) already exposes appMetrics + processMemoryInfo,
 *   but folds in startupMs / startupTiming / recentFps which a Spectron-port
 *   doesn't want. The brief allows shipping the simpler version when it more
 *   closely matches the WDIO/Spectron muscle-memory surface — that's this
 *   tool. The perf-snapshot path remains for richer diagnostics.
 *
 * Cross-process boundary note:
 *   All five tools route through `electronApp.evaluate(...)`. The payload is
 *   structured-cloned, so we keep return values plain JSON (no Date, no Buffer,
 *   no functions). Stub installation for shell.openExternal happens INSIDE the
 *   eval body so the tinyspy lives in the main process where shell does.
 */
import { z } from 'zod';
import { jsonResult, errorResult } from './_format.js';
import { resolveInstanceId, runWithInstance, INSTANCE_ID_DESCRIPTION } from './_middleware.js';
import { getConnection } from '../connection.js';
import { ClassifiedError } from '../errors.js';
import type { Telemetry } from '../telemetry.js';
import type { ToolResult } from '../types.js';

type Server = {
  tool: (
    name: string,
    description: string,
    schema: unknown,
    handler: (args: unknown) => Promise<unknown>,
  ) => void;
};

// ---------------------------------------------------------------------------
// app.getPath(name) — Electron's allowed name list (Electron 29 surface).
// Centralized here so we reject bad names BEFORE we cross the eval boundary —
// otherwise the user gets a cryptic Playwright eval rejection.
// ---------------------------------------------------------------------------

const APP_PATH_NAMES = [
  'home',
  'appData',
  'userData',
  'sessionData',
  'temp',
  'exe',
  'module',
  'desktop',
  'documents',
  'downloads',
  'music',
  'pictures',
  'videos',
  'recent',
  'logs',
  'crashDumps',
] as const;
type AppPathName = (typeof APP_PATH_NAMES)[number];
const AppPathNameSchema = z.enum(APP_PATH_NAMES);

// ---------------------------------------------------------------------------
// Helper — every sugar tool wants the same launch-mode guard. Centralized so
// the failure mode is uniform. CDP-attach has no electronApp.evaluate channel,
// so main-process work is impossible.
// ---------------------------------------------------------------------------

function requireElectronApp(instanceId: string) {
  const conn = getConnection(instanceId);
  if (!conn.electronApp) {
    throw new ClassifiedError(
      'invalid_input',
      'This tool requires launch mode (app_launch). CDP-attach connections cannot drive main-process APIs.',
    );
  }
  return conn.electronApp;
}

export function registerSugarTools(server: Server, _telemetry: Telemetry): void {
  // -------------------------------------------------------------------------
  // T2.1 — clipboard read/write
  // -------------------------------------------------------------------------

  server.tool(
    'electron_clipboard_read',
    [
      "Read the OS clipboard's plain-text contents via Electron's main-process clipboard module.",
      'Returns: { text: string }. Empty clipboard returns { text: "" }.',
      'Requires launch mode (app_launch) — CDP-attach connections cannot drive clipboard.',
    ].join('\n'),
    {
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (rawArgs): Promise<ToolResult> => {
      const { instanceId } = rawArgs as { instanceId?: string };
      return runWithInstance(instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const id = resolveInstanceId(instanceId);
          const electronApp = requireElectronApp(id);
          const text = await electronApp.evaluate(({ clipboard }) => {
            try {
              return clipboard.readText();
            } catch {
              return '';
            }
          });
          return jsonResult({ text: typeof text === 'string' ? text : '' });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  server.tool(
    'electron_clipboard_write',
    [
      "Write a plain-text string to the OS clipboard via Electron's main-process clipboard module.",
      'Returns: { written: true, text } on success.',
      'Requires launch mode (app_launch).',
    ].join('\n'),
    {
      text: z.string(),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (rawArgs): Promise<ToolResult> => {
      const { text, instanceId } = rawArgs as { text: string; instanceId?: string };
      return runWithInstance(instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const id = resolveInstanceId(instanceId);
          const electronApp = requireElectronApp(id);
          await electronApp.evaluate(({ clipboard }, payload: string) => {
            clipboard.writeText(payload);
          }, text);
          return jsonResult({ written: true, text });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  // -------------------------------------------------------------------------
  // T2.2 — shell.openExternal with stub modes
  //
  // Stub modes:
  //   'capture' (default) — replaces shell.openExternal with a recorder. The
  //     recorder pushes to a global array on the main process so repeated
  //     calls accumulate. Returns { captured: true, url, callCount }.
  //   'noop'              — replaces shell.openExternal with a silent resolver.
  //     Returns { stubbed: 'noop', url }. No browser spawn.
  //   'real'              — actually invokes the original shell.openExternal.
  //     Returns { opened: true, url }.
  //
  // Capture-mode persistence: we stash the recorder + a captured-call array
  // under a global symbol so repeated tool invocations share state and other
  // tools (T3.4 / T4.x in later waves) can read from it. We do NOT use the
  // T1.1 substrate registry here because shell.openExternal is intercepted
  // per-instance in main process — the substrate's cross-process snapshot
  // surface already exists for richer use; this sugar is intentionally
  // simpler and self-contained.
  // -------------------------------------------------------------------------

  server.tool(
    'electron_shell_open_external',
    [
      'Wrap shell.openExternal(url) with a stub mode so tests do not spawn a browser.',
      'Modes:',
      "  'capture' (default) — record the URL, do NOT open the browser.",
      "  'noop'              — silently resolve, do not open.",
      "  'real'              — actually call shell.openExternal (opens the user's browser).",
      'Returns: { captured } / { stubbed } / { opened } depending on mode, with the url echoed back.',
      'Requires launch mode (app_launch).',
    ].join('\n'),
    {
      url: z.string().min(1),
      stub: z.enum(['capture', 'noop', 'real']).optional().default('capture'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (rawArgs): Promise<ToolResult> => {
      const { url, stub, instanceId } = rawArgs as {
        url: string;
        stub?: 'capture' | 'noop' | 'real';
        instanceId?: string;
      };
      const mode = stub ?? 'capture';
      return runWithInstance(instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const id = resolveInstanceId(instanceId);
          const electronApp = requireElectronApp(id);

          if (mode === 'real') {
            await electronApp.evaluate(async ({ shell }, payload: string) => {
              await shell.openExternal(payload);
            }, url);
            return jsonResult({ opened: true, url, mode: 'real' });
          }

          // capture / noop — install (or reuse) a per-instance interceptor in main.
          const result = await electronApp.evaluate(
            async ({ shell }, payload: { u: string; m: 'capture' | 'noop' }) => {
              const SYM = '__electromcp_shell_external__';
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const g = globalThis as any;
              if (!g[SYM]) {
                g[SYM] = {
                  installed: false,
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  original: shell.openExternal.bind(shell) as (u: string) => Promise<void>,
                  captured: [] as string[],
                  mode: 'capture' as 'capture' | 'noop',
                };
              }
              const slot = g[SYM];
              slot.mode = payload.m;
              if (!slot.installed) {
                // Replace shell.openExternal with our router.
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                (shell as any).openExternal = async (u: string): Promise<void> => {
                  if (slot.mode === 'noop') return;
                  slot.captured.push(u);
                };
                slot.installed = true;
              }
              // Drive the (now-stubbed) function so the call is recorded under the
              // user's chosen mode — this keeps semantics consistent whether the
              // caller used the tool directly or the app code did.
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              await (shell as any).openExternal(payload.u);
              return {
                callCount: slot.captured.length,
                captured: [...slot.captured] as string[],
              };
            },
            { u: url, m: mode },
          );

          if (mode === 'capture') {
            return jsonResult({
              captured: true,
              url,
              callCount: result.callCount,
              capturedUrls: result.captured,
            });
          }
          return jsonResult({ stubbed: 'noop', url });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  // -------------------------------------------------------------------------
  // T2.3 — app.getPath(name)
  // -------------------------------------------------------------------------

  server.tool(
    'electron_app_get_path',
    [
      'Read a special directory path from the running app via app.getPath(name).',
      `Allowed names: ${APP_PATH_NAMES.join(', ')}.`,
      'Returns: { name, path }. Requires launch mode.',
    ].join('\n'),
    {
      name: AppPathNameSchema,
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (rawArgs): Promise<ToolResult> => {
      const { name, instanceId } = rawArgs as { name: AppPathName; instanceId?: string };
      return runWithInstance(instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const id = resolveInstanceId(instanceId);
          const electronApp = requireElectronApp(id);
          const path = await electronApp.evaluate(({ app }, n: string) => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            return (app.getPath as any)(n) as string;
          }, name);
          return jsonResult({ name, path });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  // -------------------------------------------------------------------------
  // T2.4 — Spectron-sugar app metrics.
  //
  // Simpler than `app_perf_snapshot` (T6.1) on purpose — see file header.
  // No startupMs, no recentFps, no startupTiming.
  // -------------------------------------------------------------------------

  server.tool(
    'electron_app_get_metrics',
    [
      "Spectron-style: returns app.getAppMetrics() + process.getProcessMemoryInfo() for the main process.",
      'Result shape: { appMetrics: ProcessMetric[], processMemoryInfo: { private, shared, residentSet? } | null }.',
      'For richer diagnostics (startup time, multi-process memory trends, FPS hooks) use app_perf_snapshot instead.',
      'Requires launch mode.',
    ].join('\n'),
    {
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (rawArgs): Promise<ToolResult> => {
      const { instanceId } = rawArgs as { instanceId?: string };
      return runWithInstance(instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const id = resolveInstanceId(instanceId);
          const electronApp = requireElectronApp(id);
          const data = await electronApp.evaluate(async ({ app }) => {
            // appMetrics: normalize shape to plain JSON for structured-clone safety.
            const appMetrics = app.getAppMetrics().map((m) => ({
              pid: m.pid,
              type: m.type,
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              name: (m as any).name as string | undefined,
              cpu: {
                percentCPUUsage: m.cpu?.percentCPUUsage ?? 0,
                idleWakeupsPerSecond: m.cpu?.idleWakeupsPerSecond,
              },
              memory: {
                workingSetSize: m.memory?.workingSetSize ?? 0,
                peakWorkingSetSize: m.memory?.peakWorkingSetSize ?? 0,
              },
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              creationTime: (m as any).creationTime as number | undefined,
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              sandboxed: (m as any).sandboxed as boolean | undefined,
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              integrityLevel: (m as any).integrityLevel as string | undefined,
            }));

            let processMemoryInfo: {
              private: number;
              shared: number;
              residentSet?: number;
            } | null = null;
            try {
              const raw = await process.getProcessMemoryInfo();
              processMemoryInfo = {
                // Match T6.1 unit convention: convert kB → bytes for consistency
                // with Node's process.memoryUsage() (also bytes). Operators
                // comparing the two surfaces don't have to remember the unit.
                private: (raw.private ?? 0) * 1024,
                shared: (raw.shared ?? 0) * 1024,
                residentSet:
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  (raw as any).residentSet !== undefined
                    ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
                      (raw as any).residentSet * 1024
                    : undefined,
              };
            } catch {
              processMemoryInfo = null;
            }
            return { appMetrics, processMemoryInfo };
          });
          return jsonResult(data);
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );
}

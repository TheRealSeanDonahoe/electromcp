/**
 * T6.1 — `app_perf_snapshot()` data collector.
 *
 * Returns a single object with:
 *   - `startupMs`        : ms from `electron.launch()` invocation to
 *                          `app.whenReady()` resolution. Null in attach mode.
 *   - `processMetrics`   : `app.getAppMetrics()` per process (PID, CPU, memory,
 *                          type, name). Live data — pulled fresh each call.
 *   - `processMemoryInfo`: `process.getProcessMemoryInfo()` for the main
 *                          process (private/shared/resident bytes).
 *   - `recentFps`        : Null by default. When called with `{ includeFps: true }`
 *                          we run a short (~2s) Chromium content_tracing pass
 *                          in the frame-event categories and parse the JSON
 *                          for compositor frame markers — see `fps.ts` and the
 *                          v2.1 PULL-BACK note in `T6.3`. The 2s wall-clock
 *                          pause is opt-in; default callers see no latency
 *                          regression vs v2.0.
 *
 * Runs entirely in the main process via `electronApp.evaluate()` — the payload
 * round-trips through structured-clone, so we keep returns plain JSON
 * (no Date objects, no Buffers, no functions).
 *
 * Multi-instance (T1.4): every snapshot reads from the named instance's
 * connection + startup timing. Instances are independent.
 */
import { promises as fs } from 'fs';
import path from 'path';
import os from 'os';
import { ClassifiedError } from '../errors.js';
import { getConnection, getStartupTiming, DEFAULT_INSTANCE_ID } from '../connection.js';
import { extractFpsFromTrace, FPS_TRACE_CATEGORIES } from './fps.js';

/** Shape of a single process row from `app.getAppMetrics()`, normalized. */
export interface ProcessMetric {
  pid: number;
  type: string;
  /** Optional service name (Electron 12+: e.g. 'GPU', 'Utility: Network Service'). */
  name?: string;
  /** CPU usage in percent of one core (Electron's reporting). */
  cpu: { percentCPUUsage: number; idleWakeupsPerSecond?: number };
  /** Working-set memory totals, in kilobytes (Electron's units). */
  memory: { workingSetSize: number; peakWorkingSetSize: number };
  /** When available — uptime in seconds since process spawn. */
  creationTime?: number;
  sandboxed?: boolean;
  integrityLevel?: string;
}

/** Total memory bytes for the main Node process. */
export interface ProcessMemoryInfo {
  /** Bytes mapped only into this process. */
  private: number;
  /** Bytes shared with other processes. */
  shared: number;
  /** Resident set bytes (Linux/Win) or footprint (macOS). */
  residentSet?: number;
}

export interface PerfSnapshot {
  /** Unix-ms timestamp when this snapshot was assembled. */
  collectedAt: number;
  /** Instance the snapshot belongs to (multi-instance — T1.4). */
  instanceId: string;
  /**
   * Cold-start time. Null when:
   *   - connection is in CDP-attach mode (we never observed launch), OR
   *   - readyAt was never captured (e.g. eval failed silently).
   */
  startupMs: number | null;
  /** Raw timestamps used to compute startupMs — surfaced for debugging. */
  startupTiming: {
    launchStartedAt: number | null;
    readyAt: number | null;
  };
  /** One row per Electron sub-process. Empty array if main eval was unavailable. */
  processMetrics: ProcessMetric[];
  /** Main-process memory totals. Null if `process.getProcessMemoryInfo()` rejects. */
  processMemoryInfo: ProcessMemoryInfo | null;
  /**
   * Mean compositor FPS across the sample window. Null unless the snapshot
   * was collected with `{ includeFps: true }` (which runs a 2s trace).
   *
   * Historical note: in v2.0 the type was `number[] | null` — we widened it
   * to also accept a scalar so the trace-derived value (single mean) round-trips
   * cleanly through structured-clone without callers having to unwrap an array.
   */
  recentFps: number | number[] | null;
  /** Length of the FPS sample window in ms. Only set when `includeFps` was true. */
  sampleWindowMs?: number;
  /** Total deduped frame events observed in the sample. Only set when `includeFps`. */
  frameCount?: number;
}

export interface PerfSnapshotOptions {
  /**
   * When true, run a ~2 second contentTracing pass to extract a real FPS
   * number. OPT-IN — costs 2 seconds wall-clock per snapshot, so default
   * `app_perf_snapshot` calls remain cheap.
   */
  includeFps?: boolean;
  /** Override the trace duration. Defaults to 2000 ms. */
  fpsSampleMs?: number;
}

/**
 * Collect a perf snapshot for the named instance. Throws ClassifiedError when
 * the instance is not connected. Falls back to partial data (empty arrays /
 * null fields) when individual collectors throw, rather than failing the whole
 * snapshot — operators want a best-effort dump for diagnostics.
 *
 * `options.includeFps` triggers a short content_tracing pass to compute a
 * real FPS value (see `fps.ts`). It's opt-in because the trace pause is
 * 2s of wall-clock — every other field is sub-100ms.
 */
export async function getPerfSnapshot(
  instanceId: string = DEFAULT_INSTANCE_ID,
  options: PerfSnapshotOptions = {},
): Promise<PerfSnapshot> {
  const conn = getConnection(instanceId);
  const timing = getStartupTiming(instanceId);

  let processMetrics: ProcessMetric[] = [];
  let processMemoryInfo: ProcessMemoryInfo | null = null;

  if (conn.electronApp) {
    try {
      // Both calls happen in main; we serialize what we need.
      const result = await conn.electronApp.evaluate(async ({ app }) => {
        const metrics = app.getAppMetrics().map((m) => ({
          pid: m.pid,
          type: m.type,
          name: (m as unknown as { name?: string }).name,
          cpu: {
            percentCPUUsage: m.cpu?.percentCPUUsage ?? 0,
            idleWakeupsPerSecond: m.cpu?.idleWakeupsPerSecond,
          },
          memory: {
            workingSetSize: m.memory?.workingSetSize ?? 0,
            peakWorkingSetSize: m.memory?.peakWorkingSetSize ?? 0,
          },
          creationTime: (m as unknown as { creationTime?: number }).creationTime,
          sandboxed: (m as unknown as { sandboxed?: boolean }).sandboxed,
          integrityLevel: (m as unknown as { integrityLevel?: string }).integrityLevel,
        }));

        let memInfo: ProcessMemoryInfo | null = null;
        try {
          // process.getProcessMemoryInfo() is a Promise on Electron 4+.
          // Returns kilobytes — we convert to bytes for consistency with Node's
          // process.memoryUsage().
          const raw = await process.getProcessMemoryInfo();
          memInfo = {
            private: (raw.private ?? 0) * 1024,
            shared: (raw.shared ?? 0) * 1024,
            residentSet:
              (raw as unknown as { residentSet?: number }).residentSet !== undefined
                ? (raw as unknown as { residentSet: number }).residentSet * 1024
                : undefined,
          };
        } catch {
          memInfo = null;
        }

        return { metrics, memInfo };
      });

      processMetrics = result.metrics as ProcessMetric[];
      processMemoryInfo = result.memInfo as ProcessMemoryInfo | null;
    } catch (err) {
      // Don't fail the whole snapshot — record empty + let caller decide.
      // (Common cause: app already exiting / eval channel torn down.)
      void err;
    }
  } else {
    // CDP-attach mode: we don't have an electronApp handle, can't run main eval.
    // Surface as empty rather than throwing — startup is also null in this mode.
  }

  // ----- FPS pass (opt-in) -----------------------------------------------
  let recentFps: number | number[] | null = null;
  let sampleWindowMs: number | undefined;
  let frameCount: number | undefined;
  if (options.includeFps && conn.electronApp) {
    const fpsResult = await runFpsTrace(
      conn.electronApp,
      options.fpsSampleMs ?? 2000,
    );
    recentFps = fpsResult.recentFps;
    sampleWindowMs = fpsResult.sampleWindowMs;
    frameCount = fpsResult.frameCount;
  }

  return {
    collectedAt: Date.now(),
    instanceId,
    startupMs: timing.startupMs,
    startupTiming: {
      launchStartedAt: timing.launchStartedAt,
      readyAt: timing.readyAt,
    },
    processMetrics,
    processMemoryInfo,
    recentFps,
    ...(sampleWindowMs !== undefined ? { sampleWindowMs } : {}),
    ...(frameCount !== undefined ? { frameCount } : {}),
  };
}

/**
 * Run a short Chromium content_tracing pass and return the parsed FPS result.
 * Best-effort: any failure (tracing not supported, parse error, evaluate
 * channel torn down) returns a null-fps result rather than throwing — the
 * snapshot itself is more valuable than the FPS sub-field.
 *
 * NOTE: We deliberately use a *temp* path inside the main process and read
 * the file from the host. The standalone trace tool in `trace.ts` writes to
 * `.electromcp/traces/` — that's user-visible output. This pass is internal
 * tooling, the file is throwaway, so we keep it in `os.tmpdir()`.
 */
async function runFpsTrace(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  electronApp: any,
  windowMs: number,
): Promise<{
  recentFps: number | null;
  sampleWindowMs: number;
  frameCount: number;
}> {
  const tempPath = path.join(
    os.tmpdir(),
    `electromcp-fps-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.json`,
  );

  try {
    // Start tracing in the frame-event categories.
    await electronApp.evaluate(
      async ({ contentTracing }: { contentTracing: { startRecording: (cfg: unknown) => Promise<void> } }, args: { categoriesFilter: string }) => {
        await contentTracing.startRecording({
          included_categories: args.categoriesFilter
            .split(',')
            .map((s: string) => s.trim())
            .filter((s: string) => s.length > 0 && !s.startsWith('-')),
          excluded_categories: args.categoriesFilter
            .split(',')
            .map((s: string) => s.trim())
            .filter((s: string) => s.startsWith('-'))
            .map((s: string) => s.slice(1)),
        });
      },
      { categoriesFilter: FPS_TRACE_CATEGORIES },
    );

    const start = Date.now();
    await new Promise((resolve) => setTimeout(resolve, windowMs));
    const elapsed = Date.now() - start;

    const writtenPath = await electronApp.evaluate(
      async ({ contentTracing }: { contentTracing: { stopRecording: (p?: string) => Promise<string> } }, args: { tempPath: string }) => {
        const out = await contentTracing.stopRecording(args.tempPath);
        return out;
      },
      { tempPath },
    );

    const sourcePath = (writtenPath as string) || tempPath;
    const buf = await fs.readFile(sourcePath, 'utf8');
    const parsed = JSON.parse(buf);
    const fps = extractFpsFromTrace(parsed, elapsed);

    // Clean up the throwaway file. Best-effort.
    fs.unlink(sourcePath).catch(() => {});

    return fps;
  } catch (err) {
    // FPS is a nice-to-have — never blow up the whole snapshot for it.
    void err;
    return { recentFps: null, sampleWindowMs: windowMs, frameCount: 0 };
  }
}

/**
 * Convenience guard for tools that need an Electron handle (launch mode) but
 * accept an attach-mode connection silently elsewhere. Throws a uniform
 * ClassifiedError so the MCP layer can render a consistent hint.
 */
export function requireLaunchMode(instanceId: string = DEFAULT_INSTANCE_ID): void {
  const conn = getConnection(instanceId);
  if (!conn.electronApp) {
    throw new ClassifiedError(
      'invalid_input',
      'This tool requires launch mode (app_launch). CDP-attach connections cannot drive main-process APIs needed here.',
    );
  }
}

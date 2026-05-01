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
 *   - `recentFps`        : null in v2.0. Chromium's content_tracing carries
 *                          frame timing under `cc.debug` / `viz` categories;
 *                          extracting a stable FPS series without a tracing
 *                          pass would require sampling `BrowserWindow`
 *                          paint metrics on a timer (not exposed). Defer to
 *                          v2.1; tooling that wants FPS should run a perf
 *                          trace and parse the resulting JSON.
 *
 * Runs entirely in the main process via `electronApp.evaluate()` — the payload
 * round-trips through structured-clone, so we keep returns plain JSON
 * (no Date objects, no Buffers, no functions).
 *
 * Multi-instance (T1.4): every snapshot reads from the named instance's
 * connection + startup timing. Instances are independent.
 */
import { ClassifiedError } from '../errors.js';
import { getConnection, getStartupTiming, DEFAULT_INSTANCE_ID } from '../connection.js';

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
   * Last-100-frames FPS sample. Always null in v2.0 — see file header.
   * Reserved for v2.1 trace-derived implementation.
   */
  recentFps: number[] | null;
}

/**
 * Collect a perf snapshot for the named instance. Throws ClassifiedError when
 * the instance is not connected. Falls back to partial data (empty arrays /
 * null fields) when individual collectors throw, rather than failing the whole
 * snapshot — operators want a best-effort dump for diagnostics.
 */
export async function getPerfSnapshot(
  instanceId: string = DEFAULT_INSTANCE_ID,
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
    recentFps: null,
  };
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

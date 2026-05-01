/**
 * T6.2 — Content tracing wrapper.
 *
 * Wraps Electron's `contentTracing.startRecording` / `stopRecording`. The
 * default category set is Chromium's perf-recommended baseline:
 *
 *   '-*,disabled-by-default-devtools.timeline,disabled-by-default-v8.cpu_profiler'
 *
 * The leading `-*` excludes every category, then we re-include only the two
 * we want — keeps the trace small and focused. Callers may override.
 *
 * Output: a Chromium trace JSON file written to
 *   .electromcp/traces/<run-id>.json
 *
 * The file is the unmodified blob produced by `contentTracing.stopRecording()`
 * — viewable in Chrome DevTools' Performance panel (Load profile…) and in
 * `chrome://tracing` / `ui.perfetto.dev`.
 *
 * Scenarios: `start` accepts an optional `scenarios` array. These are stored
 * alongside the run-id and embedded into the trace metadata so a follow-up
 * analysis pass (T6.3 baseline) can correlate timestamps to named workflow
 * events ("clicked-send", "render-complete", etc.). v2.0 just records the
 * scenarios array; per-scenario timestamp injection lands in T6.3.
 *
 * Multi-instance (T1.4): each instance has its own active-trace handle. Two
 * instances may trace concurrently with independent run-ids.
 *
 * Platform note: Linux content_tracing is supported but requires the GPU
 * process to be running (xvfb-friendly via T1.3). Windows supports tracing
 * but `contentTracing.getCategories` can be slow on first call (~1s). macOS
 * is fastest.
 */
import { promises as fs } from 'fs';
import path from 'path';
import os from 'os';
import { ClassifiedError } from '../errors.js';
import { getConnection, DEFAULT_INSTANCE_ID } from '../connection.js';

/** Chromium's perf-recommended default categories. Keep this string literal. */
export const DEFAULT_TRACE_CATEGORIES =
  '-*,disabled-by-default-devtools.timeline,disabled-by-default-v8.cpu_profiler';

/** Where trace JSON files land. Resolved relative to process.cwd(). */
export const TRACE_DIR = path.join('.electromcp', 'traces');

interface ActiveTrace {
  runId: string;
  startedAt: number;
  scenarios: string[];
  categories: string;
}

/** Per-instance active trace registry. Only one trace per instance at a time. */
const _activeTraces: Map<string, ActiveTrace> = new Map();

export interface StartTraceOptions {
  /** Override the default Chromium category filter. Optional. */
  categories?: string;
  /**
   * Named scenario timestamps to attach to this run for later analysis.
   * Stored in the trace's metadata block; see file header for v2.0 scope.
   */
  scenarios?: string[];
  /** Override the auto-generated run id (mainly for tests). */
  runId?: string;
}

export interface StartTraceResult {
  runId: string;
  startedAt: number;
  categories: string;
  scenarios: string[];
}

export interface StopTraceResult {
  runId: string;
  startedAt: number;
  stoppedAt: number;
  durationMs: number;
  /** Absolute path to the trace JSON file. */
  tracePath: string;
  /** File size in bytes — quick sanity check before deeper analysis. */
  byteSize: number;
  scenarios: string[];
}

function newRunId(): string {
  // Compact, sortable, unique — yyyymmddhhmmssms + 4 random chars.
  const d = new Date();
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  const stamp =
    d.getFullYear().toString() +
    pad(d.getMonth() + 1) +
    pad(d.getDate()) +
    '-' +
    pad(d.getHours()) +
    pad(d.getMinutes()) +
    pad(d.getSeconds()) +
    pad(d.getMilliseconds(), 3);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${stamp}-${rand}`;
}

/** Resolve the absolute trace file path for a given run id, ensuring the dir exists. */
async function resolveTracePath(runId: string): Promise<string> {
  const dir = path.resolve(process.cwd(), TRACE_DIR);
  await fs.mkdir(dir, { recursive: true });
  return path.join(dir, `${runId}.json`);
}

/**
 * Start tracing on the named instance. Throws if a trace is already active for
 * the same instance — callers should call `stopTrace` first or use a different
 * instanceId.
 */
export async function startTrace(
  options: StartTraceOptions = {},
  instanceId: string = DEFAULT_INSTANCE_ID,
): Promise<StartTraceResult> {
  const conn = getConnection(instanceId);
  if (!conn.electronApp) {
    throw new ClassifiedError(
      'invalid_input',
      'app_perf_trace_start requires launch mode (app_launch). CDP-attach connections cannot drive contentTracing.',
    );
  }
  if (_activeTraces.has(instanceId)) {
    throw new ClassifiedError(
      'invalid_input',
      `A perf trace is already active for instance ${JSON.stringify(instanceId)}. Call app_perf_trace_stop first.`,
    );
  }

  const runId = options.runId ?? newRunId();
  const categories = options.categories ?? DEFAULT_TRACE_CATEGORIES;
  const scenarios = options.scenarios ?? [];

  await conn.electronApp.evaluate(async ({ contentTracing }, args: { categoriesFilter: string }) => {
    // Categories string is the modern shape — Chromium parses the same filter
    // syntax that --trace-config-file accepts on the command line.
    await contentTracing.startRecording({
      included_categories: args.categoriesFilter
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && !s.startsWith('-')),
      excluded_categories: args.categoriesFilter
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.startsWith('-'))
        .map((s) => s.slice(1)),
    });
  }, { categoriesFilter: categories });

  const startedAt = Date.now();
  _activeTraces.set(instanceId, { runId, startedAt, scenarios, categories });

  return { runId, startedAt, categories, scenarios };
}

/**
 * Stop the active trace and write it to disk. Returns the path + metadata.
 * Idempotent-friendly: throws ClassifiedError if no trace is active so callers
 * get a clear signal rather than a silent empty file.
 */
export async function stopTrace(
  instanceId: string = DEFAULT_INSTANCE_ID,
): Promise<StopTraceResult> {
  const active = _activeTraces.get(instanceId);
  if (!active) {
    throw new ClassifiedError(
      'invalid_input',
      `No active perf trace for instance ${JSON.stringify(instanceId)}. Call app_perf_trace_start first.`,
    );
  }
  const conn = getConnection(instanceId);
  if (!conn.electronApp) {
    // We started in launch mode; if the handle vanished, clean up state and bail.
    _activeTraces.delete(instanceId);
    throw new ClassifiedError(
      'invalid_input',
      'electronApp handle is gone — trace cannot be stopped. State has been cleared.',
    );
  }

  // Write to an OS-temp path inside main, then move into our project dir from
  // the host. contentTracing.stopRecording() takes a target path arg in older
  // APIs; modern Electron returns the path it picked when called with no arg.
  const tempPath = path.join(os.tmpdir(), `electromcp-trace-${active.runId}.json`);
  const writtenPath = await conn.electronApp.evaluate(
    async ({ contentTracing }, args: { tempPath: string }) => {
      // Two API generations. Newer (Electron 5+): stopRecording() returns Promise<string>.
      // The path arg is optional but lets us pick where the file lands.
      const out = await (contentTracing as unknown as {
        stopRecording: (p?: string) => Promise<string>;
      }).stopRecording(args.tempPath);
      return out as string;
    },
    { tempPath },
  );

  const sourcePath = writtenPath || tempPath;
  const finalPath = await resolveTracePath(active.runId);

  // Move from temp → project dir. Use copy+unlink to cross device boundaries
  // (e.g. /tmp on a different volume than the project on macOS).
  try {
    await fs.copyFile(sourcePath, finalPath);
    await fs.unlink(sourcePath).catch(() => {});
  } catch (err) {
    // If copy failed, try a rename as a last-ditch — at minimum surface the
    // raw error so callers can debug disk/permission issues.
    try {
      await fs.rename(sourcePath, finalPath);
    } catch {
      throw new ClassifiedError(
        'unknown',
        `Failed to move trace from ${sourcePath} to ${finalPath}: ${err instanceof Error ? err.message : String(err)}`,
        err,
      );
    }
  }

  // If scenarios were provided, append a sidecar metadata file. Keeps the
  // primary trace JSON spec-clean for chrome://tracing parsers.
  if (active.scenarios.length > 0) {
    const sidecarPath = `${finalPath}.scenarios.json`;
    await fs.writeFile(
      sidecarPath,
      JSON.stringify(
        {
          runId: active.runId,
          startedAt: active.startedAt,
          stoppedAt: Date.now(),
          scenarios: active.scenarios,
          categories: active.categories,
        },
        null,
        2,
      ),
    );
  }

  const stat = await fs.stat(finalPath);
  const stoppedAt = Date.now();
  _activeTraces.delete(instanceId);

  return {
    runId: active.runId,
    startedAt: active.startedAt,
    stoppedAt,
    durationMs: stoppedAt - active.startedAt,
    tracePath: finalPath,
    byteSize: stat.size,
    scenarios: active.scenarios,
  };
}

/** Test helper — drop trace state without touching disk. */
export function _resetActiveTraces(): void {
  _activeTraces.clear();
}

/** Whether a trace is currently active for this instance. */
export function isTraceActive(instanceId: string = DEFAULT_INSTANCE_ID): boolean {
  return _activeTraces.has(instanceId);
}

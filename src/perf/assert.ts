/**
 * T6.3 — `app_perf_assert` matcher.
 *
 * Provides `expect(startup).toBeUnder(1500)`-style semantics over the four
 * single-scalar metrics we expose from `getPerfSnapshot()`:
 *
 *   - `startupMs` : cold-start ms (lower is better — assert UPPER bound)
 *   - `rss`       : resident-set bytes (lower is better — assert UPPER bound)
 *   - `heap`      : main process private bytes (lower is better — UPPER bound)
 *   - `fps`       : frames per second (higher is better — assert LOWER bound)
 *   - `cpu`       : aggregate percentCPUUsage across processes (LOWER is better)
 *
 * Two modes:
 *
 *   1. **Absolute threshold** — pass `threshold`. The matcher checks against
 *      the metric's "is better when..." direction (lower-is-better metrics
 *      pass when value <= threshold; fps passes when value >= threshold).
 *
 *   2. **Baseline + tolerance** — pass `baseline` (path to a previously
 *      stored snapshot JSON) and optional `tolerance` (default 0.20 = 20%).
 *      The matcher reads the same metric from the baseline and checks the
 *      delta is within the tolerance band. Use this for regression gates
 *      ("don't let startup get more than 20% slower than last release").
 *
 * Returns a stable shape regardless of pass/fail so the MCP layer always
 * gets a structured result it can render in tool output.
 *
 * Multi-instance: `instanceId` is forwarded to `getPerfSnapshot`.
 */
import { promises as fs } from 'fs';
import { ClassifiedError } from '../errors.js';
import { DEFAULT_INSTANCE_ID } from '../connection.js';
import { getPerfSnapshot, type PerfSnapshot } from './snapshot.js';
import { extractFpsFromTrace } from './fps.js';

export type PerfMetric = 'startupMs' | 'rss' | 'heap' | 'fps' | 'cpu';

export interface PerfAssertOptions {
  metric: PerfMetric;
  /** Absolute target. Lower-is-better metrics: max allowed. fps: min allowed. */
  threshold?: number;
  /** Allowed % drift from baseline, as a fraction (0.20 = 20%). Default 0.20. */
  tolerance?: number;
  /** Path to a stored PerfSnapshot JSON. When set, comparison is delta-based. */
  baseline?: string;
  /** Multi-instance target. Defaults to 'default'. */
  instanceId?: string;
  /**
   * Pre-collected snapshot (mainly for tests / batch tools that already
   * paid the snapshot cost). When omitted we collect a fresh one.
   */
  snapshot?: PerfSnapshot;
}

export interface PerfAssertResult {
  metric: PerfMetric;
  /** True iff the metric satisfies the assertion. */
  passed: boolean;
  /** The value we measured for this metric (null if unavailable — auto-fail). */
  actual: number | null;
  /** The target we compared against — either the threshold or the baseline. */
  expected: number | null;
  /** Either 'absolute' or 'baseline'. */
  mode: 'absolute' | 'baseline';
  /** When mode='baseline', the absolute upper/lower bound we derived. */
  derivedBound?: number;
  /** When mode='baseline', the tolerance fraction used. */
  tolerance?: number;
  /** Human-readable explanation — surfaced in tool output. */
  message: string;
}

/** Whether higher values are better (`fps`) or worse (everything else). */
function isHigherBetter(metric: PerfMetric): boolean {
  return metric === 'fps';
}

/**
 * Pull the scalar value for `metric` out of a snapshot.
 *
 * Aggregations:
 *   - `rss`  → main-process residentSet bytes (or summed working-set if absent).
 *   - `heap` → main-process private bytes (best proxy without a v8 heap probe).
 *   - `cpu`  → sum of `percentCPUUsage` across all rows.
 *   - `fps`  → first scalar from `recentFps` if it's been hydrated. Note:
 *               `recentFps` is a number[] in the v2.0 type, but `extractFpsFromTrace`
 *               returns a single number; snapshot.ts normalizes both forms.
 */
export function readMetric(snap: PerfSnapshot, metric: PerfMetric): number | null {
  switch (metric) {
    case 'startupMs':
      return snap.startupMs;

    case 'rss': {
      const mem = snap.processMemoryInfo;
      if (mem && typeof mem.residentSet === 'number') return mem.residentSet;
      // Fallback: sum workingSetSize across rows (kilobytes → bytes).
      if (snap.processMetrics.length === 0) return null;
      const total = snap.processMetrics.reduce(
        (acc, m) => acc + (m.memory?.workingSetSize ?? 0),
        0,
      );
      return total * 1024;
    }

    case 'heap': {
      const mem = snap.processMemoryInfo;
      if (!mem) return null;
      return mem.private;
    }

    case 'fps': {
      const fps = snap.recentFps;
      if (fps === null) return null;
      // Tolerate both number and number[] forms — see snapshot.ts normalization.
      if (typeof fps === 'number') return fps as number;
      if (Array.isArray(fps) && fps.length > 0) {
        const sum = fps.reduce((a, b) => a + b, 0);
        return sum / fps.length;
      }
      return null;
    }

    case 'cpu': {
      if (snap.processMetrics.length === 0) return null;
      return snap.processMetrics.reduce(
        (acc, m) => acc + (m.cpu?.percentCPUUsage ?? 0),
        0,
      );
    }
  }
}

/** Read a baseline snapshot from disk. Throws ClassifiedError on parse failure. */
export async function loadBaselineSnapshot(filePath: string): Promise<PerfSnapshot> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    throw new ClassifiedError(
      'invalid_input',
      `Baseline snapshot not readable at ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
      err,
    );
  }
  try {
    return JSON.parse(raw) as PerfSnapshot;
  } catch (err) {
    throw new ClassifiedError(
      'invalid_input',
      `Baseline snapshot at ${filePath} is not valid JSON.`,
      err,
    );
  }
}

/**
 * Run the assertion. Returns a structured result — never throws on a failed
 * comparison (callers want to render the failure, not catch it). Throws only
 * when inputs are invalid (no threshold AND no baseline, unreadable baseline).
 *
 * Re-export of `extractFpsFromTrace` is unused here but kept on the import
 * graph so downstream tooling can stitch a trace-based fps assert together
 * without spelunking module paths.
 */
void extractFpsFromTrace; // keep import for type-graph completeness

export async function runPerfAssert(opts: PerfAssertOptions): Promise<PerfAssertResult> {
  if (opts.threshold === undefined && !opts.baseline) {
    throw new ClassifiedError(
      'invalid_input',
      'app_perf_assert requires either `threshold` (absolute) or `baseline` (delta-based).',
    );
  }

  const snap =
    opts.snapshot ?? (await getPerfSnapshot(opts.instanceId ?? DEFAULT_INSTANCE_ID));
  const actual = readMetric(snap, opts.metric);
  const higherIsBetter = isHigherBetter(opts.metric);

  if (actual === null) {
    return {
      metric: opts.metric,
      passed: false,
      actual: null,
      expected: opts.threshold ?? null,
      mode: opts.baseline ? 'baseline' : 'absolute',
      message: `Metric ${opts.metric} unavailable (collector returned null) — assertion fails open.`,
    };
  }

  // Mode 1: absolute threshold.
  if (opts.threshold !== undefined && !opts.baseline) {
    const passed = higherIsBetter ? actual >= opts.threshold : actual <= opts.threshold;
    return {
      metric: opts.metric,
      passed,
      actual,
      expected: opts.threshold,
      mode: 'absolute',
      message: passed
        ? `${opts.metric}=${actual} ${higherIsBetter ? '>=' : '<='} ${opts.threshold} (passed)`
        : `${opts.metric}=${actual} ${higherIsBetter ? 'below' : 'above'} threshold ${opts.threshold} (failed)`,
    };
  }

  // Mode 2: baseline + tolerance.
  if (opts.baseline) {
    const baselineSnap = await loadBaselineSnapshot(opts.baseline);
    const baselineValue = readMetric(baselineSnap, opts.metric);
    if (baselineValue === null) {
      return {
        metric: opts.metric,
        passed: false,
        actual,
        expected: null,
        mode: 'baseline',
        message: `Baseline snapshot has no value for ${opts.metric} — cannot compare.`,
      };
    }
    const tolerance = opts.tolerance ?? 0.2;
    // For lower-is-better metrics: derived upper bound = baseline * (1 + tolerance)
    // For higher-is-better metrics: derived lower bound = baseline * (1 - tolerance)
    const derivedBound = higherIsBetter
      ? baselineValue * (1 - tolerance)
      : baselineValue * (1 + tolerance);
    const passed = higherIsBetter ? actual >= derivedBound : actual <= derivedBound;
    return {
      metric: opts.metric,
      passed,
      actual,
      expected: baselineValue,
      mode: 'baseline',
      derivedBound,
      tolerance,
      message: passed
        ? `${opts.metric}=${actual} within ${(tolerance * 100).toFixed(0)}% of baseline ${baselineValue} (bound: ${derivedBound.toFixed(2)}, passed)`
        : `${opts.metric}=${actual} drifted past ${(tolerance * 100).toFixed(0)}% tolerance from baseline ${baselineValue} (bound: ${derivedBound.toFixed(2)}, failed)`,
    };
  }

  // Should be unreachable due to the invariant check above.
  throw new ClassifiedError('invalid_input', 'app_perf_assert: unreachable mode dispatch.');
}

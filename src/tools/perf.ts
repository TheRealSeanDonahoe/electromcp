/**
 * T6.1 + T6.2 + T6.3 — Perf tool registrations.
 *
 * Tools:
 *   - `app_perf_snapshot`     — single-shot startup + per-process metrics dump.
 *                                Pass `includeFps: true` to opt into a 2s
 *                                content_tracing pass that yields a real FPS
 *                                number (T6.3 / v2.1 pull-back).
 *   - `app_perf_trace_start`  — begin contentTracing recording.
 *   - `app_perf_trace_stop`   — stop and persist trace JSON.
 *   - `app_perf_assert`       — `expect(metric).toBeUnder(threshold)` matcher
 *                                with absolute or baseline+tolerance modes.
 */
import { z } from 'zod';
import { jsonResult, errorResult } from './_format.js';
import type { Telemetry } from '../telemetry.js';
import { getPerfSnapshot } from '../perf/snapshot.js';
import { startTrace, stopTrace } from '../perf/trace.js';
import { runPerfAssert } from '../perf/assert.js';
import { DEFAULT_INSTANCE_ID } from '../connection.js';

type Server = {
  tool: (
    name: string,
    description: string,
    schema: unknown,
    handler: (args: unknown) => Promise<unknown>,
  ) => void;
};

export function registerPerfTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'app_perf_snapshot',
    [
      'Capture a per-process performance snapshot.',
      'Returns: startupMs (cold-start time, null in attach mode),',
      '  processMetrics (per-pid CPU/memory rows from app.getAppMetrics),',
      '  processMemoryInfo (main-process private/shared/resident bytes),',
      '  recentFps (null by default; pass includeFps:true to run a 2s trace and',
      '  populate it with a real number plus sampleWindowMs / frameCount).',
      'Multi-instance safe: pass instanceId to target a specific app.',
    ].join('\n'),
    {
      instanceId: z.string().optional(),
      includeFps: z.boolean().optional(),
      fpsSampleMs: z.number().int().positive().optional(),
    },
    async (rawArgs) => {
      const { instanceId, includeFps, fpsSampleMs } = rawArgs as {
        instanceId?: string;
        includeFps?: boolean;
        fpsSampleMs?: number;
      };
      try {
        const snapshot = await getPerfSnapshot(instanceId ?? DEFAULT_INSTANCE_ID, {
          includeFps,
          fpsSampleMs,
        });
        return jsonResult(snapshot);
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_perf_trace_start',
    [
      'Start a Chromium content_tracing recording. One trace per instance at a time.',
      "Default categories: '-*,disabled-by-default-devtools.timeline,disabled-by-default-v8.cpu_profiler'",
      "  (Chromium's perf-recommended baseline — small, focused, viewable in chrome://tracing).",
      'Optional `scenarios` array attaches named workflow markers (stored in a sidecar; per-marker',
      '  timestamp injection lands in T6.3).',
      'Use app_perf_trace_stop to finalize and write the trace JSON to .electromcp/traces/<run-id>.json.',
    ].join('\n'),
    {
      categories: z.string().optional(),
      scenarios: z.array(z.string()).optional(),
      runId: z.string().optional(),
      instanceId: z.string().optional(),
    },
    async (rawArgs) => {
      const args = rawArgs as {
        categories?: string;
        scenarios?: string[];
        runId?: string;
        instanceId?: string;
      };
      try {
        const result = await startTrace(
          {
            categories: args.categories,
            scenarios: args.scenarios,
            runId: args.runId,
          },
          args.instanceId ?? DEFAULT_INSTANCE_ID,
        );
        return jsonResult(result);
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_perf_assert',
    [
      'Assert a perf metric meets a threshold or stays within tolerance of a baseline.',
      "Metrics: 'startupMs' | 'rss' | 'heap' | 'fps' | 'cpu'.",
      'Mode 1 (absolute): pass `threshold`. Lower-is-better metrics pass when value <=',
      '  threshold; fps passes when value >= threshold.',
      'Mode 2 (baseline): pass `baseline` (path to a stored snapshot JSON) and optional',
      '  `tolerance` (default 0.20 = +/-20%). Compares the same metric and asserts the',
      '  drift is within the tolerance band.',
      'For fps assertions, collect the snapshot with includeFps:true first or the',
      '  result will fail open (recentFps unavailable).',
      'Returns: { passed, actual, expected, mode, derivedBound?, tolerance?, message }.',
    ].join('\n'),
    {
      metric: z.enum(['startupMs', 'rss', 'heap', 'fps', 'cpu']),
      threshold: z.number().optional(),
      tolerance: z.number().positive().optional(),
      baseline: z.string().optional(),
      instanceId: z.string().optional(),
    },
    async (rawArgs) => {
      const args = rawArgs as {
        metric: 'startupMs' | 'rss' | 'heap' | 'fps' | 'cpu';
        threshold?: number;
        tolerance?: number;
        baseline?: string;
        instanceId?: string;
      };
      try {
        const result = await runPerfAssert({
          metric: args.metric,
          threshold: args.threshold,
          tolerance: args.tolerance,
          baseline: args.baseline,
          instanceId: args.instanceId ?? DEFAULT_INSTANCE_ID,
        });
        return jsonResult(result);
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_perf_trace_stop',
    [
      'Stop the active content_tracing recording and persist the trace JSON.',
      'Returns: tracePath (absolute), byteSize, durationMs, runId, scenarios.',
      'Throws if no trace is active for this instance.',
    ].join('\n'),
    {
      instanceId: z.string().optional(),
    },
    async (rawArgs) => {
      const { instanceId } = rawArgs as { instanceId?: string };
      try {
        const result = await stopTrace(instanceId ?? DEFAULT_INSTANCE_ID);
        return jsonResult(result);
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

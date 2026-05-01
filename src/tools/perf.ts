/**
 * T6.1 + T6.2 — Perf tool registrations.
 *
 * Tools:
 *   - `app_perf_snapshot`     — single-shot startup + per-process metrics dump.
 *   - `app_perf_trace_start`  — begin contentTracing recording.
 *   - `app_perf_trace_stop`   — stop and persist trace JSON.
 *
 * `app_perf_assert` is intentionally not here — that's T6.3 in W5 (depends on
 * baseline storage). Adding it now would entangle this module with the
 * baseline-format API still being designed.
 */
import { z } from 'zod';
import { jsonResult, errorResult } from './_format.js';
import type { Telemetry } from '../telemetry.js';
import { getPerfSnapshot } from '../perf/snapshot.js';
import { startTrace, stopTrace } from '../perf/trace.js';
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
      '  recentFps (always null in v2.0 — extract from a perf trace instead).',
      'Multi-instance safe: pass instanceId to target a specific app.',
    ].join('\n'),
    {
      instanceId: z.string().optional(),
    },
    async (rawArgs) => {
      const { instanceId } = rawArgs as { instanceId?: string };
      try {
        const snapshot = await getPerfSnapshot(instanceId ?? DEFAULT_INSTANCE_ID);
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

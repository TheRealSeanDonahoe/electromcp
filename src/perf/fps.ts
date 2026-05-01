/**
 * T6.3 / v2.1 pull-back — FPS extraction from a Chromium content_tracing run.
 *
 * v2.0 left `recentFps` null because no in-process Electron API exposes a
 * stable rolling FPS series. The honest path is to run a *short* trace in
 * the categories that emit per-frame compositor events, then parse the
 * resulting JSON for frame timestamps.
 *
 * Categories used (see `FPS_TRACE_CATEGORIES`):
 *   - `disabled-by-default-cc.debug.frames` — emits `BeginFrame`,
 *     `BeginFrameArgs`, and related compositor frame markers
 *   - `disabled-by-default-toplevel.flow`   — provides cross-thread flow IDs
 *     so we can stitch a frame's begin → submit → draw if present
 *   - `viz`                                 — emits viz-side draw events
 *     (`OnBeginFrame`, `Display::DrawAndSwap`) on Electron 22+ where the
 *     display compositor moved out of the GPU process
 *
 * We intentionally do NOT enable the full `cc` or `gpu` categories — those
 * blow trace size up by an order of magnitude and most events are noise for
 * an FPS counter.
 *
 * The fps computation is dumb-on-purpose: collect every event whose `name`
 * matches our frame-event set, dedupe identical timestamps (compositor often
 * fires Begin+Args at the same `ts`), divide frame count by elapsed window.
 *
 * IMPORTANT: This module does NOT start its own trace — `extractFpsFromTrace`
 * accepts a parsed Chromium trace JSON (object or array form) and returns
 * a result. The orchestrator that owns the 2-second window lives in
 * `snapshot.ts` so that callers paying the latency cost see it spelled out
 * in the call site (`includeFps: true`).
 */

/**
 * Category filter string — same shape `contentTracing.startRecording`
 * accepts. Tilde-prefix excludes everything else, then re-includes only
 * the frame-relevant categories.
 */
export const FPS_TRACE_CATEGORIES =
  '-*,disabled-by-default-cc.debug.frames,disabled-by-default-toplevel.flow,viz';

/**
 * Names of trace events we treat as "a frame was emitted".
 *
 * The list is intentionally permissive — across Electron 22 → 29 the exact
 * event names drift (`BeginFrame` → `BeginFrameArgs` → `OnBeginFrame`).
 * Counting any of them once per (ts, pid, tid) tuple gets us within a few
 * percent of the true compositor frame count, which is fine for an
 * "is the app stuttering?" signal.
 */
const FRAME_EVENT_NAMES = new Set<string>([
  'BeginFrame',
  'BeginFrameArgs',
  'OnBeginFrame',
  'DrawFrame',
  'Frame',
  'Display::DrawAndSwap',
  'Graphics.Pipeline',
  'PipelineReporter',
]);

/** Minimal shape of a Chromium trace event (we only touch the fields we use). */
interface TraceEvent {
  /** Wall-clock-ish microseconds since trace start. */
  ts?: number;
  /** Event name. */
  name?: string;
  /** Category. */
  cat?: string;
  /** Phase character — 'X' (complete), 'B'/'E' (begin/end), 'I' (instant), etc. */
  ph?: string;
  pid?: number;
  tid?: number;
}

export interface FpsResult {
  /** Mean frames-per-second over the sample window. Null if no frames found. */
  recentFps: number | null;
  /** How long the trace ran for, in ms. */
  sampleWindowMs: number;
  /** Raw frame count after dedup. */
  frameCount: number;
}

/**
 * Parse a Chromium trace blob and compute mean FPS.
 *
 * Accepts either the array form (`[event, event, ...]`) or the object form
 * (`{ traceEvents: [...] }`) — both are valid per the trace format spec.
 *
 * Returns `recentFps: null` (rather than 0) when the trace contains zero
 * frame events — distinguishes "trace ran but app was idle" from "we got
 * data and the app is at 0 FPS", which would be a different bug.
 *
 * `sampleWindowMs` is computed from the first → last frame event timestamp
 * when possible, falling back to the caller-supplied `fallbackWindowMs`
 * (typically the wall-clock elapsed). Using the data-driven window is
 * more accurate when the trace started before frames began emitting.
 */
export function extractFpsFromTrace(
  traceJson: unknown,
  fallbackWindowMs: number,
): FpsResult {
  const events = normalizeTraceEvents(traceJson);

  // Collect frame-event timestamps, deduped on (ts, pid, tid). Begin+Args
  // pairs from the same compositor tick share `ts` to the microsecond — we
  // don't want to double-count them.
  const seen = new Set<string>();
  const tsList: number[] = [];

  for (const ev of events) {
    if (!ev || typeof ev !== 'object') continue;
    if (typeof ev.name !== 'string') continue;
    if (!FRAME_EVENT_NAMES.has(ev.name)) continue;
    if (typeof ev.ts !== 'number') continue;
    // Skip 'E' (end) phase to avoid double-counting Begin/End pairs.
    if (ev.ph === 'E') continue;

    const key = `${ev.ts}|${ev.pid ?? 0}|${ev.tid ?? 0}|${ev.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    tsList.push(ev.ts);
  }

  if (tsList.length === 0) {
    return { recentFps: null, sampleWindowMs: fallbackWindowMs, frameCount: 0 };
  }

  tsList.sort((a, b) => a - b);
  const firstTs = tsList[0];
  const lastTs = tsList[tsList.length - 1];
  // ts is microseconds; convert to ms for window math.
  const dataWindowMs = Math.max(1, (lastTs - firstTs) / 1000);

  // Prefer the data-driven window unless we only have one event (then fall
  // back to wall-clock — single event over Xs of trace = 1/X fps, not Inf).
  const sampleWindowMs = tsList.length >= 2 ? dataWindowMs : fallbackWindowMs;

  const fps = (tsList.length / sampleWindowMs) * 1000;

  return {
    recentFps: roundTo(fps, 2),
    sampleWindowMs: Math.round(sampleWindowMs),
    frameCount: tsList.length,
  };
}

function normalizeTraceEvents(blob: unknown): TraceEvent[] {
  if (Array.isArray(blob)) return blob as TraceEvent[];
  if (blob && typeof blob === 'object') {
    const inner = (blob as { traceEvents?: unknown }).traceEvents;
    if (Array.isArray(inner)) return inner as TraceEvent[];
  }
  return [];
}

function roundTo(n: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

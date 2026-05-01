/**
 * T6.3 / v2.1 — FPS extraction unit tests.
 *
 * We exercise `extractFpsFromTrace` directly with synthetic trace blobs.
 * No Electron launch required — the parser is pure CPU work over JSON.
 *
 * Coverage:
 *   1. Object form (`{ traceEvents: [...] }`) parses correctly.
 *   2. Array form (`[event, ...]`) parses correctly.
 *   3. Empty/no-frame trace returns `recentFps: null` (NOT 0).
 *   4. Dedup on (ts, pid, tid, name) — Begin+Args at same ts counted once.
 *   5. 'E' phase events are skipped (no double counting Begin/End pairs).
 *   6. Sample window is computed from data when >=2 events are present.
 *   7. Single-event fallback uses caller-supplied wall-clock window.
 *   8. Non-frame events are ignored.
 */
import { extractFpsFromTrace, FPS_TRACE_CATEGORIES } from '../build/perf/fps.js';

describe('extractFpsFromTrace (T6.3 / v2.1)', () => {
  test('FPS_TRACE_CATEGORIES includes the documented frame categories', () => {
    expect(FPS_TRACE_CATEGORIES).toContain('disabled-by-default-cc.debug.frames');
    expect(FPS_TRACE_CATEGORIES).toContain('disabled-by-default-toplevel.flow');
    expect(FPS_TRACE_CATEGORIES).toContain('viz');
    // Leading -* exclusion is required for "small focused trace" semantics.
    expect(FPS_TRACE_CATEGORIES.startsWith('-*')).toBe(true);
  });

  test('object form: parses traceEvents and computes mean FPS', () => {
    // 60 frames over 1_000_000 microseconds (1 second) → 60 fps.
    const events = [];
    for (let i = 0; i < 60; i++) {
      events.push({
        cat: 'disabled-by-default-cc.debug.frames',
        name: 'BeginFrame',
        ph: 'I',
        ts: i * (1_000_000 / 60),
        pid: 1,
        tid: 2,
      });
    }
    const trace = { traceEvents: events };
    const result = extractFpsFromTrace(trace, 2000);
    expect(result.frameCount).toBe(60);
    // 60 events span (59/60)s → 60/((59/60)*1) = 61.02 fps. Round to ~60.
    expect(result.recentFps).toBeGreaterThan(55);
    expect(result.recentFps).toBeLessThan(65);
    // Sample window comes from data, not from the 2000ms fallback.
    expect(result.sampleWindowMs).toBeLessThan(1100);
  });

  test('array form: same parser handles flat-array trace blobs', () => {
    const events = [];
    for (let i = 0; i < 30; i++) {
      events.push({ name: 'OnBeginFrame', ts: i * 33333, ph: 'I', pid: 1, tid: 1 });
    }
    const result = extractFpsFromTrace(events, 1000);
    expect(result.frameCount).toBe(30);
    expect(result.recentFps).toBeGreaterThan(25);
    expect(result.recentFps).toBeLessThan(35);
  });

  test('empty trace returns recentFps: null (not 0) — distinguishes idle from broken', () => {
    expect(extractFpsFromTrace({ traceEvents: [] }, 2000)).toEqual({
      recentFps: null,
      sampleWindowMs: 2000,
      frameCount: 0,
    });
    expect(extractFpsFromTrace([], 2000).recentFps).toBeNull();
    expect(extractFpsFromTrace(null, 2000).recentFps).toBeNull();
    expect(extractFpsFromTrace({}, 2000).recentFps).toBeNull();
  });

  test('dedups Begin+Args at identical ts/pid/tid/name', () => {
    const events = [
      // Two events at t=0 with same key → counted once.
      { name: 'BeginFrame', ts: 0, pid: 1, tid: 1, ph: 'I' },
      { name: 'BeginFrame', ts: 0, pid: 1, tid: 1, ph: 'I' },
      // Distinct event (different name) at same ts → counted.
      { name: 'BeginFrameArgs', ts: 0, pid: 1, tid: 1, ph: 'I' },
      { name: 'BeginFrame', ts: 16_667, pid: 1, tid: 1, ph: 'I' },
    ];
    const result = extractFpsFromTrace(events, 1000);
    expect(result.frameCount).toBe(3);
  });

  test("skips 'E' phase events to avoid B/E double-counting", () => {
    const events = [
      { name: 'DrawFrame', ts: 0, ph: 'B', pid: 1, tid: 1 },
      { name: 'DrawFrame', ts: 16_667, ph: 'E', pid: 1, tid: 1 },
      { name: 'DrawFrame', ts: 33_333, ph: 'B', pid: 1, tid: 1 },
      { name: 'DrawFrame', ts: 50_000, ph: 'E', pid: 1, tid: 1 },
    ];
    const result = extractFpsFromTrace(events, 1000);
    // Only the B-phase events count.
    expect(result.frameCount).toBe(2);
  });

  test('non-frame events are ignored', () => {
    const events = [
      { name: 'RunTask', ts: 0, ph: 'X', pid: 1, tid: 1 },
      { name: 'thread_name', ts: 0, ph: 'M', pid: 1, tid: 1 },
      { name: 'BeginFrame', ts: 16_667, ph: 'I', pid: 1, tid: 1 },
      { name: 'BeginFrame', ts: 33_333, ph: 'I', pid: 1, tid: 1 },
    ];
    const result = extractFpsFromTrace(events, 1000);
    expect(result.frameCount).toBe(2);
  });

  test('single-event fallback uses caller-supplied wall-clock window', () => {
    const result = extractFpsFromTrace(
      [{ name: 'BeginFrame', ts: 500_000, ph: 'I', pid: 1, tid: 1 }],
      2000,
    );
    expect(result.frameCount).toBe(1);
    // Fallback path: 1 event over 2000ms → 0.5 fps, NOT Infinity.
    expect(result.sampleWindowMs).toBe(2000);
    expect(result.recentFps).toBeCloseTo(0.5, 1);
  });
});

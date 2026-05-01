/**
 * T6.1 + T6.2 — perf snapshot + content tracing round-trip tests.
 *
 * Coverage:
 *   1. `getPerfSnapshot()` returns the documented shape — startupMs, processMetrics
 *      (>=1 row, with the main process), processMemoryInfo (private/shared bytes),
 *      recentFps (null in v2.0 per brief), startupTiming (raw timestamps).
 *   2. `startTrace()` / `stopTrace()` round-trip writes a non-empty JSON file
 *      that parses cleanly with JSON.parse — verifies trace integrity.
 *   3. Sidecar scenarios file is created when scenarios are passed.
 *
 * Uses the raw-dev fixture so we exercise the real launch path.
 */
import { createRequire } from 'module';
import path from 'path';
import { promises as fs } from 'fs';
import { fileURLToPath } from 'url';
import { connect, disconnect, getStartupTiming } from '../build/connection.js';
import { getPerfSnapshot } from '../build/perf/snapshot.js';
import {
  startTrace,
  stopTrace,
  isTraceActive,
  _resetActiveTraces,
  TRACE_DIR,
} from '../build/perf/trace.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures/raw-dev/main.js');

describe('perf snapshot + trace (T6.1 + T6.2)', () => {
  beforeAll(async () => {
    await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] });
  }, 60_000);

  afterAll(async () => {
    try {
      _resetActiveTraces();
    } catch {
      /* ignore */
    }
    try {
      await disconnect();
    } catch {
      /* ignore */
    }
  });

  test('startup timing is captured by connect()', () => {
    const t = getStartupTiming();
    expect(t.launchStartedAt).toBeGreaterThan(0);
    expect(t.readyAt).toBeGreaterThan(0);
    expect(t.startupMs).toBeGreaterThan(0);
    // Ready must come at-or-after launch start.
    expect(t.readyAt).toBeGreaterThanOrEqual(t.launchStartedAt);
  });

  test('app_perf_snapshot returns valid shape', async () => {
    const snap = await getPerfSnapshot();

    // Top-level shape
    expect(typeof snap.collectedAt).toBe('number');
    expect(snap.collectedAt).toBeGreaterThan(0);
    expect(snap.instanceId).toBe('default');
    expect(typeof snap.startupMs).toBe('number');
    expect(snap.startupMs).toBeGreaterThan(0);

    // startupTiming object
    expect(snap.startupTiming).toBeDefined();
    expect(typeof snap.startupTiming.launchStartedAt).toBe('number');
    expect(typeof snap.startupTiming.readyAt).toBe('number');

    // processMetrics: at least one row, each row has pid + cpu + memory
    expect(Array.isArray(snap.processMetrics)).toBe(true);
    expect(snap.processMetrics.length).toBeGreaterThan(0);
    for (const m of snap.processMetrics) {
      expect(typeof m.pid).toBe('number');
      expect(typeof m.type).toBe('string');
      expect(m.cpu).toBeDefined();
      expect(typeof m.cpu.percentCPUUsage).toBe('number');
      expect(m.memory).toBeDefined();
      expect(typeof m.memory.workingSetSize).toBe('number');
    }

    // processMemoryInfo: present and non-zero on the supported platforms.
    // On some constrained CI environments this can be null — accept that.
    if (snap.processMemoryInfo !== null) {
      expect(typeof snap.processMemoryInfo.private).toBe('number');
      expect(typeof snap.processMemoryInfo.shared).toBe('number');
    }

    // recentFps explicitly null in v2.0 per brief.
    expect(snap.recentFps).toBeNull();
  }, 30_000);

  test('app_perf_trace_start / stop produces a non-empty valid JSON file', async () => {
    expect(isTraceActive()).toBe(false);
    const startResult = await startTrace({});
    expect(typeof startResult.runId).toBe('string');
    expect(startResult.runId.length).toBeGreaterThan(0);
    expect(isTraceActive()).toBe(true);

    // Let the trace collect at least a little data.
    await new Promise((resolve) => setTimeout(resolve, 500));

    const stopResult = await stopTrace();
    expect(stopResult.runId).toBe(startResult.runId);
    expect(typeof stopResult.tracePath).toBe('string');
    expect(stopResult.byteSize).toBeGreaterThan(0);
    expect(stopResult.durationMs).toBeGreaterThanOrEqual(0);
    expect(isTraceActive()).toBe(false);

    // Trace path lives under .electromcp/traces/
    expect(stopResult.tracePath).toContain(TRACE_DIR);

    // File exists and is parseable JSON.
    const buf = await fs.readFile(stopResult.tracePath, 'utf8');
    expect(buf.length).toBeGreaterThan(0);
    const parsed = JSON.parse(buf);
    // Chromium trace JSON is either an array of events or an object with `traceEvents`.
    const isValidTrace =
      Array.isArray(parsed) ||
      (parsed && typeof parsed === 'object' && Array.isArray(parsed.traceEvents));
    expect(isValidTrace).toBe(true);
  }, 60_000);

  test('scenarios sidecar file is written when scenarios are provided', async () => {
    const startResult = await startTrace({ scenarios: ['marker-a', 'marker-b'] });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const stopResult = await stopTrace();

    const sidecarPath = `${stopResult.tracePath}.scenarios.json`;
    const buf = await fs.readFile(sidecarPath, 'utf8');
    const sidecar = JSON.parse(buf);
    expect(sidecar.runId).toBe(startResult.runId);
    expect(sidecar.scenarios).toEqual(['marker-a', 'marker-b']);
    expect(typeof sidecar.startedAt).toBe('number');
    expect(typeof sidecar.stoppedAt).toBe('number');
    expect(typeof sidecar.categories).toBe('string');
  }, 60_000);
});

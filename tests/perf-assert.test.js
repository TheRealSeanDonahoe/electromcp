/**
 * T6.3 — `app_perf_assert` matcher unit tests.
 *
 * We exercise `runPerfAssert` directly with synthetic `PerfSnapshot` objects
 * passed through the `snapshot` opt. No Electron launch — the matcher is a
 * pure function over the snapshot shape.
 *
 * Coverage:
 *   1. Absolute mode: lower-is-better metrics (startupMs, rss, heap, cpu).
 *   2. Absolute mode: higher-is-better metric (fps).
 *   3. Baseline mode: drift within / outside tolerance.
 *   4. Custom tolerance overrides the default 20%.
 *   5. Missing baseline file raises ClassifiedError(invalid_input).
 *   6. Calling with neither threshold nor baseline raises invalid_input.
 *   7. Unavailable metric (collector returned null) → fails open with message.
 *   8. `readMetric` aggregations (rss fallback, cpu sum) match expectations.
 */
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import {
  runPerfAssert,
  readMetric,
  loadBaselineSnapshot,
} from '../build/perf/assert.js';

/** Build a synthetic snapshot — we only set the fields each test needs. */
function makeSnapshot(overrides = {}) {
  return {
    collectedAt: 1_700_000_000_000,
    instanceId: 'default',
    startupMs: 1200,
    startupTiming: { launchStartedAt: 0, readyAt: 1200 },
    processMetrics: [
      {
        pid: 1,
        type: 'Browser',
        cpu: { percentCPUUsage: 5 },
        memory: { workingSetSize: 100_000, peakWorkingSetSize: 100_000 },
      },
      {
        pid: 2,
        type: 'Renderer',
        cpu: { percentCPUUsage: 10 },
        memory: { workingSetSize: 200_000, peakWorkingSetSize: 200_000 },
      },
    ],
    processMemoryInfo: {
      private: 150_000_000,
      shared: 50_000_000,
      residentSet: 300_000_000,
    },
    recentFps: null,
    ...overrides,
  };
}

describe('runPerfAssert — absolute threshold mode (T6.3)', () => {
  test('startupMs <= threshold → passes', async () => {
    const snap = makeSnapshot({ startupMs: 1200 });
    const result = await runPerfAssert({
      metric: 'startupMs',
      threshold: 1500,
      snapshot: snap,
    });
    expect(result.passed).toBe(true);
    expect(result.actual).toBe(1200);
    expect(result.expected).toBe(1500);
    expect(result.mode).toBe('absolute');
    expect(result.message).toContain('passed');
  });

  test('startupMs > threshold → fails', async () => {
    const snap = makeSnapshot({ startupMs: 1800 });
    const result = await runPerfAssert({
      metric: 'startupMs',
      threshold: 1500,
      snapshot: snap,
    });
    expect(result.passed).toBe(false);
    expect(result.actual).toBe(1800);
    expect(result.message).toContain('above');
  });

  test('rss reads residentSet bytes from processMemoryInfo', async () => {
    const snap = makeSnapshot();
    const result = await runPerfAssert({
      metric: 'rss',
      threshold: 500_000_000,
      snapshot: snap,
    });
    expect(result.passed).toBe(true);
    expect(result.actual).toBe(300_000_000);
  });

  test('rss falls back to summed working-set when residentSet absent', () => {
    const snap = makeSnapshot({
      processMemoryInfo: { private: 1, shared: 1 }, // no residentSet
    });
    // 100_000 + 200_000 KB = 300_000 KB → 307_200_000 bytes
    expect(readMetric(snap, 'rss')).toBe(300_000 * 1024);
  });

  test('heap reads main private bytes', () => {
    const snap = makeSnapshot();
    expect(readMetric(snap, 'heap')).toBe(150_000_000);
  });

  test('cpu sums percentCPUUsage across all process rows', () => {
    const snap = makeSnapshot();
    expect(readMetric(snap, 'cpu')).toBe(15);
  });

  test('fps higher-is-better: actual >= threshold passes', async () => {
    const snap = makeSnapshot({ recentFps: 58 });
    const result = await runPerfAssert({
      metric: 'fps',
      threshold: 55,
      snapshot: snap,
    });
    expect(result.passed).toBe(true);
    expect(result.actual).toBe(58);
    expect(result.message).toContain('passed');
  });

  test('fps higher-is-better: actual < threshold fails', async () => {
    const snap = makeSnapshot({ recentFps: 30 });
    const result = await runPerfAssert({
      metric: 'fps',
      threshold: 55,
      snapshot: snap,
    });
    expect(result.passed).toBe(false);
    expect(result.message).toContain('below');
  });

  test('fps tolerates legacy number[] form by averaging', () => {
    const snap = makeSnapshot({ recentFps: [55, 60, 65] });
    expect(readMetric(snap, 'fps')).toBe(60);
  });
});

describe('runPerfAssert — baseline + tolerance mode (T6.3)', () => {
  let tmpFile;

  beforeEach(async () => {
    tmpFile = path.join(os.tmpdir(), `electromcp-baseline-${Date.now()}.json`);
  });

  afterEach(async () => {
    if (tmpFile) await fs.unlink(tmpFile).catch(() => {});
  });

  test('passes when current value within +20% of baseline (default tolerance)', async () => {
    await fs.writeFile(tmpFile, JSON.stringify(makeSnapshot({ startupMs: 1000 })));
    const snap = makeSnapshot({ startupMs: 1100 }); // +10% drift
    const result = await runPerfAssert({
      metric: 'startupMs',
      baseline: tmpFile,
      snapshot: snap,
    });
    expect(result.mode).toBe('baseline');
    expect(result.passed).toBe(true);
    expect(result.expected).toBe(1000);
    expect(result.derivedBound).toBe(1200); // 1000 * 1.20
    expect(result.tolerance).toBe(0.2);
  });

  test('fails when current value exceeds derived bound', async () => {
    await fs.writeFile(tmpFile, JSON.stringify(makeSnapshot({ startupMs: 1000 })));
    const snap = makeSnapshot({ startupMs: 1300 }); // +30% drift, exceeds default 20%
    const result = await runPerfAssert({
      metric: 'startupMs',
      baseline: tmpFile,
      snapshot: snap,
    });
    expect(result.passed).toBe(false);
    expect(result.derivedBound).toBe(1200);
    expect(result.message).toContain('drifted');
  });

  test('custom tolerance overrides default', async () => {
    await fs.writeFile(tmpFile, JSON.stringify(makeSnapshot({ startupMs: 1000 })));
    const snap = makeSnapshot({ startupMs: 1300 });
    const result = await runPerfAssert({
      metric: 'startupMs',
      baseline: tmpFile,
      tolerance: 0.5, // +50% allowed
      snapshot: snap,
    });
    expect(result.passed).toBe(true);
    expect(result.tolerance).toBe(0.5);
    expect(result.derivedBound).toBe(1500);
  });

  test('fps higher-is-better: derived LOWER bound = baseline * (1 - tolerance)', async () => {
    await fs.writeFile(tmpFile, JSON.stringify(makeSnapshot({ recentFps: 60 })));
    const snap = makeSnapshot({ recentFps: 50 }); // dropped to ~83% of baseline
    const result = await runPerfAssert({
      metric: 'fps',
      baseline: tmpFile,
      tolerance: 0.2,
      snapshot: snap,
    });
    // Bound = 60 * 0.8 = 48. Actual 50 >= 48 → passes.
    expect(result.derivedBound).toBeCloseTo(48, 5);
    expect(result.passed).toBe(true);
  });

  test('fps higher-is-better: fails when below derived lower bound', async () => {
    await fs.writeFile(tmpFile, JSON.stringify(makeSnapshot({ recentFps: 60 })));
    const snap = makeSnapshot({ recentFps: 40 }); // 67% of baseline
    const result = await runPerfAssert({
      metric: 'fps',
      baseline: tmpFile,
      tolerance: 0.2,
      snapshot: snap,
    });
    expect(result.passed).toBe(false);
    expect(result.derivedBound).toBeCloseTo(48, 5);
  });

  test('missing baseline file raises ClassifiedError(invalid_input)', async () => {
    await expect(
      loadBaselineSnapshot('/nonexistent/path/baseline.json'),
    ).rejects.toMatchObject({ category: 'invalid_input' });
  });

  test('malformed baseline JSON raises ClassifiedError(invalid_input)', async () => {
    await fs.writeFile(tmpFile, 'not valid json');
    await expect(loadBaselineSnapshot(tmpFile)).rejects.toMatchObject({
      category: 'invalid_input',
    });
  });
});

describe('runPerfAssert — input validation', () => {
  test('throws when neither threshold nor baseline is provided', async () => {
    const snap = makeSnapshot();
    await expect(
      runPerfAssert({ metric: 'startupMs', snapshot: snap }),
    ).rejects.toMatchObject({ category: 'invalid_input' });
  });

  test('null actual fails open with explanatory message', async () => {
    const snap = makeSnapshot({ recentFps: null });
    const result = await runPerfAssert({
      metric: 'fps',
      threshold: 30,
      snapshot: snap,
    });
    expect(result.passed).toBe(false);
    expect(result.actual).toBeNull();
    expect(result.message).toContain('unavailable');
  });
});

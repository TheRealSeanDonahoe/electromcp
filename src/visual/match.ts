/**
 * T6.4 — Visual screenshot match (minimal viable).
 *
 * `screenshotMatch({ name, mask?, tolerance? })`:
 *   1. Take a `page.screenshot()`.
 *   2. Apply auto-mask (titlebar / traffic-light region per platform) plus any
 *      caller-supplied mask regions.
 *   3. Resolve baseline path: `.electromcp/baselines/<platform>/<name>.png`.
 *   4. If baseline missing → save the current screenshot AS the baseline,
 *      return `{ result: 'baseline-created', path }`.
 *   5. If baseline exists → run pixelmatch, compute diff %, write a diff PNG
 *      to `.electromcp/diffs/<name>-diff.png`, return
 *      `{ result: 'pass'|'fail', diffPixels, diffPercent, diffImagePath }`.
 *
 * v2.0 scope: per-OS baselines only. Docker normalization → v2.1.
 */

import fs from 'fs';
import path from 'path';
// pngjs is CJS — import default and pull `PNG` off it.
import pngjs from 'pngjs';
const { PNG } = pngjs;
// pixelmatch v6 is ESM with a default export.
import pixelmatch from 'pixelmatch';
import type { Page } from 'playwright';
import { applyMask, autoMaskForPlatform, type MaskRegion } from './mask.js';
import { generateDiffReport } from './diff-report.js';

export interface ScreenshotMatchOptions {
  /** Logical name of this baseline — used as filename. Required. */
  name: string;
  /** Extra mask regions, merged with the auto per-OS mask. */
  mask?: MaskRegion[];
  /**
   * Pixelmatch threshold (0 = strictest, 1 = ignore everything).
   * Default 0.1 — matches pixelmatch's own default and is "good enough" for v2.0.
   */
  tolerance?: number;
  /**
   * Maximum allowed diff percent (0..1) before `result: 'fail'`.
   * Default 0.01 (1%) — small enough to catch real regressions, large enough
   * to swallow font hinting / GPU sub-pixel jitter.
   */
  maxDiffPercent?: number;
  /** Override baseline root (defaults to `<cwd>/.electromcp/baselines`). */
  baselineRoot?: string;
  /** Override diff root (defaults to `<cwd>/.electromcp/diffs`). */
  diffRoot?: string;
  /** Override `process.platform` for testing. */
  platform?: NodeJS.Platform;
}

export type ScreenshotMatchResult =
  | {
      result: 'baseline-created';
      path: string;
      width: number;
      height: number;
    }
  | {
      result: 'pass' | 'fail';
      diffPixels: number;
      diffPercent: number;
      diffImagePath: string;
      baselinePath: string;
      width: number;
      height: number;
      /** Present only when result === 'fail': absolute path to the HTML report. */
      diffReportPath?: string;
    }
  | {
      result: 'size-mismatch';
      diffImagePath: null;
      baselinePath: string;
      currentSize: { width: number; height: number };
      baselineSize: { width: number; height: number };
    };

const DEFAULT_TOLERANCE = 0.1;
const DEFAULT_MAX_DIFF_PERCENT = 0.01;

function resolveBaselineRoot(opts: ScreenshotMatchOptions): string {
  return opts.baselineRoot ?? path.join(process.cwd(), '.electromcp', 'baselines');
}

function resolveDiffRoot(opts: ScreenshotMatchOptions): string {
  return opts.diffRoot ?? path.join(process.cwd(), '.electromcp', 'diffs');
}

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

/**
 * Decode a PNG buffer into raw RGBA bytes plus dimensions.
 * Synchronous parse — pngjs's `PNG.sync.read` is the cleanest path.
 */
function decodePng(buffer: Buffer): { data: Buffer; width: number; height: number } {
  const png = PNG.sync.read(buffer);
  return { data: png.data, width: png.width, height: png.height };
}

/**
 * Encode RGBA bytes back to a PNG buffer.
 */
function encodePng(data: Buffer, width: number, height: number): Buffer {
  const png = new PNG({ width, height });
  data.copy(png.data);
  return PNG.sync.write(png);
}

/**
 * Apply auto-mask + user-supplied mask to a freshly-decoded screenshot.
 * Mutates `data` in place.
 */
function applyAllMasks(
  data: Buffer,
  width: number,
  height: number,
  platform: NodeJS.Platform,
  userMask: MaskRegion[] | undefined,
): void {
  const auto = autoMaskForPlatform(platform, width);
  const all = userMask && userMask.length ? [...auto, ...userMask] : auto;
  applyMask(data, width, height, all);
}

/**
 * Lower-level entry point: takes an already-captured screenshot buffer.
 * Useful for tests that don't want to spin up a real Page.
 */
export function screenshotMatchFromBuffer(
  screenshot: Buffer,
  options: ScreenshotMatchOptions,
): ScreenshotMatchResult {
  if (!options.name || !/^[\w.\-]+$/.test(options.name)) {
    throw new Error(
      `screenshotMatch: invalid name '${options.name}' — must match [\\w.\\-]+`,
    );
  }
  const platform = options.platform ?? process.platform;
  const tolerance = options.tolerance ?? DEFAULT_TOLERANCE;
  const maxDiffPercent = options.maxDiffPercent ?? DEFAULT_MAX_DIFF_PERCENT;

  const baselineRoot = resolveBaselineRoot(options);
  const diffRoot = resolveDiffRoot(options);
  const platformDir = path.join(baselineRoot, platform);
  const baselinePath = path.join(platformDir, `${options.name}.png`);
  const diffPath = path.join(diffRoot, `${options.name}-diff.png`);

  // Decode + mask the current screenshot.
  const current = decodePng(screenshot);
  applyAllMasks(current.data, current.width, current.height, platform, options.mask);
  const maskedCurrentBuffer = encodePng(current.data, current.width, current.height);

  // First call: no baseline → create one and exit.
  if (!fs.existsSync(baselinePath)) {
    ensureDir(platformDir);
    fs.writeFileSync(baselinePath, maskedCurrentBuffer);
    return {
      result: 'baseline-created',
      path: baselinePath,
      width: current.width,
      height: current.height,
    };
  }

  // Subsequent call: load baseline and diff.
  const baselineBuffer = fs.readFileSync(baselinePath);
  const baseline = decodePng(baselineBuffer);

  if (baseline.width !== current.width || baseline.height !== current.height) {
    return {
      result: 'size-mismatch',
      diffImagePath: null,
      baselinePath,
      currentSize: { width: current.width, height: current.height },
      baselineSize: { width: baseline.width, height: baseline.height },
    };
  }

  const diffData = Buffer.alloc(current.width * current.height * 4);
  const diffPixels = pixelmatch(
    baseline.data,
    current.data,
    diffData,
    current.width,
    current.height,
    { threshold: tolerance },
  );
  const totalPixels = current.width * current.height;
  const diffPercent = totalPixels === 0 ? 0 : diffPixels / totalPixels;

  ensureDir(diffRoot);
  const diffPng = encodePng(diffData, current.width, current.height);
  fs.writeFileSync(diffPath, diffPng);

  const passed = diffPercent <= maxDiffPercent;
  let diffReportPath: string | undefined;
  if (!passed) {
    // On fail, also emit the side-by-side HTML report. We swallow report
    // errors — the structured JSON result is the primary output and a
    // missing HTML page must not turn a fail into a crash.
    try {
      const report = generateDiffReport({
        name: options.name,
        baselinePng: baselineBuffer,
        currentPng: maskedCurrentBuffer,
        diffPng,
        diffPercent,
        diffRoot,
      });
      diffReportPath = report.htmlPath;
    } catch {
      // intentionally ignored
    }
  }

  return {
    result: passed ? 'pass' : 'fail',
    diffPixels,
    diffPercent,
    diffImagePath: diffPath,
    baselinePath,
    width: current.width,
    height: current.height,
    ...(diffReportPath ? { diffReportPath } : {}),
  };
}

/**
 * Top-level entry point: takes a Playwright `Page`, captures a screenshot,
 * and runs the match.
 */
export async function screenshotMatch(
  page: Page,
  options: ScreenshotMatchOptions,
): Promise<ScreenshotMatchResult> {
  const buffer = await page.screenshot({ type: 'png' });
  return screenshotMatchFromBuffer(buffer, options);
}

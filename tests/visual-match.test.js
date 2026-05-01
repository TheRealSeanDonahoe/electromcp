/**
 * T6.4 — Visual screenshot match (minimal viable) tests.
 *
 * Three required cases:
 *   1. First call creates a baseline.
 *   2. Second call (same image) passes.
 *   3. Third call (modified image) fails with diff image.
 *
 * Plus a couple of supporting cases:
 *   - mask.ts auto-mask returns the right regions per platform
 *   - mask.ts applyMask blanks pixels in place
 *   - per-OS baseline directory is created on first run
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import pngjs from 'pngjs';
const { PNG } = pngjs;

import { autoMaskForPlatform, applyMask } from '../build/visual/mask.js';
import { screenshotMatchFromBuffer } from '../build/visual/match.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Build a flat solid-color PNG buffer for tests. */
function makeSolidPng(width, height, color) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      png.data[i] = color[0];
      png.data[i + 1] = color[1];
      png.data[i + 2] = color[2];
      png.data[i + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

/**
 * Build a PNG that's mostly identical to `baseColor` but a centered rectangle
 * is `accentColor`. Used to produce a meaningful diff in case 3.
 */
function makePngWithRect(width, height, baseColor, accentColor, rect) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const inRect =
        x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
      const c = inRect ? accentColor : baseColor;
      png.data[i] = c[0];
      png.data[i + 1] = c[1];
      png.data[i + 2] = c[2];
      png.data[i + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

function makeTempRoots() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'electromcp-visual-match-'));
  return {
    tmp,
    baselineRoot: path.join(tmp, 'baselines'),
    diffRoot: path.join(tmp, 'diffs'),
  };
}

describe('mask.ts (T6.4)', () => {
  test('autoMaskForPlatform: macOS returns titlebar band + traffic-light region', () => {
    const regions = autoMaskForPlatform('darwin', 800);
    expect(regions).toEqual([
      { x: 0, y: 0, width: 800, height: 28 },
      { x: 0, y: 0, width: 80, height: 28 },
    ]);
  });

  test('autoMaskForPlatform: Windows returns single 32px titlebar band', () => {
    const regions = autoMaskForPlatform('win32', 800);
    expect(regions).toEqual([{ x: 0, y: 0, width: 800, height: 32 }]);
  });

  test('autoMaskForPlatform: Linux returns single 28px titlebar band', () => {
    const regions = autoMaskForPlatform('linux', 800);
    expect(regions).toEqual([{ x: 0, y: 0, width: 800, height: 28 }]);
  });

  test('applyMask blanks the right pixels in place', () => {
    const w = 10;
    const h = 5;
    const data = Buffer.alloc(w * h * 4, 200); // fill with grey
    applyMask(data, w, h, [{ x: 2, y: 1, width: 3, height: 2 }]);
    // pixel inside the masked rect: black + opaque
    const inside = (1 * w + 2) * 4;
    expect(data[inside]).toBe(0);
    expect(data[inside + 1]).toBe(0);
    expect(data[inside + 2]).toBe(0);
    expect(data[inside + 3]).toBe(255);
    // pixel outside: untouched
    const outside = (4 * w + 9) * 4;
    expect(data[outside]).toBe(200);
  });
});

describe('screenshotMatchFromBuffer (T6.4)', () => {
  let roots;
  beforeEach(() => {
    roots = makeTempRoots();
  });
  afterEach(() => {
    try {
      fs.rmSync(roots.tmp, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  test('case 1: first call creates a per-OS baseline file', () => {
    const platform = 'linux';
    const png = makeSolidPng(64, 48, [120, 200, 80]);
    const result = screenshotMatchFromBuffer(png, {
      name: 'home',
      platform,
      baselineRoot: roots.baselineRoot,
      diffRoot: roots.diffRoot,
    });
    expect(result.result).toBe('baseline-created');
    if (result.result !== 'baseline-created') return;
    const expectedPath = path.join(roots.baselineRoot, platform, 'home.png');
    expect(result.path).toBe(expectedPath);
    expect(fs.existsSync(expectedPath)).toBe(true);
    // Per-OS directory was created.
    expect(fs.existsSync(path.join(roots.baselineRoot, platform))).toBe(true);
  });

  test('case 2: second call with the same image passes', () => {
    const platform = 'linux';
    const png = makeSolidPng(64, 48, [120, 200, 80]);
    const first = screenshotMatchFromBuffer(png, {
      name: 'home',
      platform,
      baselineRoot: roots.baselineRoot,
      diffRoot: roots.diffRoot,
    });
    expect(first.result).toBe('baseline-created');

    const second = screenshotMatchFromBuffer(png, {
      name: 'home',
      platform,
      baselineRoot: roots.baselineRoot,
      diffRoot: roots.diffRoot,
    });
    expect(second.result).toBe('pass');
    if (second.result !== 'pass') return;
    expect(second.diffPixels).toBe(0);
    expect(second.diffPercent).toBe(0);
    expect(fs.existsSync(second.diffImagePath)).toBe(true);
  });

  test('case 3: modified image fails with diff image written', () => {
    const platform = 'linux';
    // Baseline: solid blue 100x100.
    const baselinePng = makeSolidPng(100, 100, [40, 80, 200]);
    const first = screenshotMatchFromBuffer(baselinePng, {
      name: 'home',
      platform,
      baselineRoot: roots.baselineRoot,
      diffRoot: roots.diffRoot,
    });
    expect(first.result).toBe('baseline-created');

    // Modified: same blue with a 30x30 red rect in the middle (well outside
    // the auto-mask band so the diff isn't swallowed).
    const modifiedPng = makePngWithRect(
      100,
      100,
      [40, 80, 200],
      [255, 0, 0],
      { x: 35, y: 50, width: 30, height: 30 },
    );
    const second = screenshotMatchFromBuffer(modifiedPng, {
      name: 'home',
      platform,
      baselineRoot: roots.baselineRoot,
      diffRoot: roots.diffRoot,
    });
    expect(second.result).toBe('fail');
    if (second.result !== 'fail') return;
    // 30x30 = 900 changed pixels out of 10000 = 9% — well above default 1% gate.
    expect(second.diffPixels).toBeGreaterThan(800);
    expect(second.diffPercent).toBeGreaterThan(0.05);
    expect(fs.existsSync(second.diffImagePath)).toBe(true);
    expect(second.diffImagePath.endsWith('home-diff.png')).toBe(true);
  });

  test('auto-mask hides changes inside the titlebar band', () => {
    const platform = 'darwin';
    // Baseline: solid white.
    const baseline = makeSolidPng(120, 100, [255, 255, 255]);
    const first = screenshotMatchFromBuffer(baseline, {
      name: 'masked',
      platform,
      baselineRoot: roots.baselineRoot,
      diffRoot: roots.diffRoot,
    });
    expect(first.result).toBe('baseline-created');

    // Change ONLY pixels inside the auto-masked region (top 28px).
    // Auto-mask should blank both → diff = 0 → pass.
    const changedTitlebar = makePngWithRect(
      120,
      100,
      [255, 255, 255],
      [0, 0, 0],
      { x: 0, y: 0, width: 60, height: 20 }, // inside the 28px band
    );
    const second = screenshotMatchFromBuffer(changedTitlebar, {
      name: 'masked',
      platform,
      baselineRoot: roots.baselineRoot,
      diffRoot: roots.diffRoot,
    });
    expect(second.result).toBe('pass');
    if (second.result !== 'pass') return;
    expect(second.diffPixels).toBe(0);
  });

  test('rejects invalid baseline names', () => {
    const png = makeSolidPng(10, 10, [0, 0, 0]);
    expect(() =>
      screenshotMatchFromBuffer(png, {
        name: '../escape',
        baselineRoot: roots.baselineRoot,
        diffRoot: roots.diffRoot,
      }),
    ).toThrow(/invalid name/);
  });
});

/**
 * T6.5 — HTML diff report tests.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import pngjs from 'pngjs';
const { PNG } = pngjs;

import {
  buildDiffReportHtml,
  generateDiffReport,
  formatTimestampSlug,
} from '../build/visual/diff-report.js';

function makeSolidPng(w, h, color) {
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      png.data[i] = color[0];
      png.data[i + 1] = color[1];
      png.data[i + 2] = color[2];
      png.data[i + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

describe('diff-report.ts (T6.5)', () => {
  let tmp;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'electromcp-diff-report-'));
  });
  afterEach(() => {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  test('formatTimestampSlug is filesystem-safe', () => {
    const slug = formatTimestampSlug(new Date('2026-05-01T17:30:00.123Z'));
    expect(slug).toBe('2026-05-01_17-30-00');
  });

  test('buildDiffReportHtml embeds three base64 PNGs and the diff %', () => {
    const baseline = makeSolidPng(8, 8, [0, 0, 255]);
    const current = makeSolidPng(8, 8, [255, 0, 0]);
    const diff = makeSolidPng(8, 8, [0, 255, 0]);
    const html = buildDiffReportHtml({
      name: 'home',
      baselinePng: baseline,
      currentPng: current,
      diffPng: diff,
      diffPercent: 0.0234,
      timestamp: new Date('2026-05-01T17:30:00Z'),
    });

    // Self-contained: three data URIs, no external image refs.
    const dataUris = (html.match(/data:image\/png;base64,/g) || []).length;
    expect(dataUris).toBe(3);
    expect(html).not.toMatch(/<img [^>]*src="https?:/);

    // Renders the diff %.
    expect(html).toMatch(/2\.340%/);

    // Has the three labelled panels.
    expect(html).toMatch(/Baseline/);
    expect(html).toMatch(/Current/);
    expect(html).toMatch(/Diff overlay/);

    // Escapes the name safely (test no-op here, just confirm the slot exists).
    expect(html).toMatch(/<code>home<\/code>/);
  });

  test('buildDiffReportHtml escapes special chars in name', () => {
    const png = makeSolidPng(2, 2, [0, 0, 0]);
    const html = buildDiffReportHtml({
      name: '<script>alert(1)</script>',
      baselinePng: png,
      currentPng: png,
      diffPng: png,
      diffPercent: 0,
    });
    expect(html).not.toMatch(/<script>alert/);
    expect(html).toMatch(/&lt;script&gt;/);
  });

  test('generateDiffReport writes <name>-<slug>.html into diffRoot', () => {
    const png = makeSolidPng(4, 4, [10, 20, 30]);
    const result = generateDiffReport({
      name: 'home',
      baselinePng: png,
      currentPng: png,
      diffPng: png,
      diffPercent: 0.05,
      diffRoot: tmp,
      timestamp: new Date('2026-05-01T17:30:00Z'),
    });
    expect(result.htmlPath).toBe(path.join(tmp, 'home-2026-05-01_17-30-00.html'));
    expect(fs.existsSync(result.htmlPath)).toBe(true);
    const onDisk = fs.readFileSync(result.htmlPath, 'utf8');
    expect(onDisk).toBe(result.html);
  });

  test('generateDiffReport rejects bad names', () => {
    const png = makeSolidPng(2, 2, [0, 0, 0]);
    expect(() =>
      generateDiffReport({
        name: '../escape',
        baselinePng: png,
        currentPng: png,
        diffPng: png,
        diffPercent: 0,
        diffRoot: tmp,
      }),
    ).toThrow(/invalid name/);
  });
});

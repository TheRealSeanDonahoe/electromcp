/**
 * T6.5 — HTML diff report generator.
 *
 * Produces a self-contained HTML page (no external assets) that shows the
 * baseline, the current screenshot, and the diff overlay side-by-side. Images
 * are embedded as base64 data URIs so the file can be moved/zipped without
 * breaking. Saved to `.electromcp/diffs/<name>-<timestamp>.html`.
 *
 * The "no external assets" rule matters: callers (CI, sandboxed reviewers,
 * email attachments) routinely view these without network access.
 */

import fs from 'fs';
import path from 'path';

export interface DiffReportInput {
  name: string;
  baselinePng: Buffer;
  currentPng: Buffer;
  diffPng: Buffer;
  diffPercent: number;
  /** Override timestamp (for deterministic tests). */
  timestamp?: Date;
  /** Override output dir (defaults to `<cwd>/.electromcp/diffs`). */
  diffRoot?: string;
}

export interface DiffReportResult {
  htmlPath: string;
  html: string;
}

function defaultDiffRoot(): string {
  return path.join(process.cwd(), '.electromcp', 'diffs');
}

/**
 * Format a Date into a filesystem-safe timestamp slug.
 * 2026-05-01T17:30:00.000Z → 2026-05-01_17-30-00
 */
export function formatTimestampSlug(d: Date): string {
  const iso = d.toISOString();
  return iso.replace('T', '_').replace(/:/g, '-').replace(/\..+$/, '');
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pngDataUri(buffer: Buffer): string {
  return `data:image/png;base64,${buffer.toString('base64')}`;
}

/**
 * Build the HTML body. Exposed for tests so they can assert structure without
 * touching the filesystem.
 */
export function buildDiffReportHtml(input: DiffReportInput): string {
  const name = escapeHtml(input.name);
  const pct = (input.diffPercent * 100).toFixed(3);
  const timestamp = (input.timestamp ?? new Date()).toISOString();
  const baselineSrc = pngDataUri(input.baselinePng);
  const currentSrc = pngDataUri(input.currentPng);
  const diffSrc = pngDataUri(input.diffPng);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>electromcp diff — ${name}</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 14px/1.4 -apple-system, system-ui, sans-serif; margin: 0; padding: 24px; background: #111; color: #eee; }
  h1 { margin: 0 0 8px; font-size: 20px; }
  .meta { color: #aaa; margin-bottom: 24px; font-size: 13px; }
  .meta strong { color: #fff; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
  .panel { background: #1a1a1a; border: 1px solid #2a2a2a; border-radius: 6px; padding: 12px; }
  .panel h2 { font-size: 14px; margin: 0 0 8px; color: #ccc; text-transform: uppercase; letter-spacing: 0.05em; }
  .panel img { width: 100%; height: auto; display: block; image-rendering: pixelated; background: #000; }
  .pct { font-variant-numeric: tabular-nums; }
  .fail { color: #ff6b6b; }
  .pass { color: #51cf66; }
</style>
</head>
<body>
  <h1>Visual diff: <code>${name}</code></h1>
  <div class="meta">
    <strong>diff:</strong> <span class="pct ${input.diffPercent > 0.01 ? 'fail' : 'pass'}">${pct}%</span>
    &nbsp;·&nbsp; <strong>generated:</strong> ${escapeHtml(timestamp)}
  </div>
  <div class="grid">
    <div class="panel"><h2>Baseline</h2><img alt="baseline" src="${baselineSrc}"></div>
    <div class="panel"><h2>Current</h2><img alt="current" src="${currentSrc}"></div>
    <div class="panel"><h2>Diff overlay</h2><img alt="diff" src="${diffSrc}"></div>
  </div>
</body>
</html>
`;
}

/**
 * Generate the HTML report and write it to disk. Returns the absolute path
 * plus the rendered HTML string (handy for inline/tests).
 */
export function generateDiffReport(input: DiffReportInput): DiffReportResult {
  if (!input.name || !/^[\w.\-]+$/.test(input.name)) {
    throw new Error(
      `generateDiffReport: invalid name '${input.name}' — must match [\\w.\\-]+`,
    );
  }
  const html = buildDiffReportHtml(input);
  const dir = input.diffRoot ?? defaultDiffRoot();
  fs.mkdirSync(dir, { recursive: true });
  const slug = formatTimestampSlug(input.timestamp ?? new Date());
  const htmlPath = path.join(dir, `${input.name}-${slug}.html`);
  fs.writeFileSync(htmlPath, html, 'utf8');
  return { htmlPath, html };
}

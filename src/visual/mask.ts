/**
 * T6.4 — Visual screenshot match: per-OS chrome mask detection.
 *
 * v2.0 scope cut: per-OS auto-mask only. Docker normalization → v2.1.
 *
 * Goal: blank out the OS-controlled chrome that varies between runs (titlebar,
 * traffic-light buttons, focus highlights) so pixelmatch only diffs renderer
 * content. Cheap heuristic — wide enough to catch the variance, narrow enough
 * to miss app content.
 *
 * Default regions per OS (good enough for v2.0):
 *   - macOS (`darwin`):   top 28px titlebar band + 80x28 traffic-light region
 *                         (top-left corner). The 28px band already covers the
 *                         traffic lights; the explicit region is reported for
 *                         clarity / for callers wanting to mask only that part.
 *   - Windows (`win32`):  top 32px titlebar band (typical Windows 10/11 chrome)
 *   - Linux (`linux`):    top 28px titlebar band (GNOME / KDE common case)
 *
 * Callers may pass extra `MaskRegion[]` entries; they merge with the auto-mask.
 */

export interface MaskRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Return the auto-mask regions for the current platform.
 *
 * Width is required because the titlebar band stretches the full window width.
 * If `width` is unknown (e.g. before screenshot is taken) pass `0`; the caller
 * should re-resolve once it has the real screenshot dimensions.
 */
export function autoMaskForPlatform(
  platform: NodeJS.Platform,
  width: number,
): MaskRegion[] {
  switch (platform) {
    case 'darwin':
      return [
        // Full titlebar band (covers traffic lights + window header)
        { x: 0, y: 0, width, height: 28 },
        // Explicit traffic-light region (subset of the band; documented for clarity)
        { x: 0, y: 0, width: 80, height: 28 },
      ];
    case 'win32':
      return [{ x: 0, y: 0, width, height: 32 }];
    case 'linux':
      return [{ x: 0, y: 0, width, height: 28 }];
    default:
      // Unknown platform — be conservative and mask the same band macOS uses.
      return [{ x: 0, y: 0, width, height: 28 }];
  }
}

/**
 * Apply a list of mask regions to an RGBA pixel buffer in place.
 * Masked pixels are set to opaque black so they always match between baseline
 * and current — pixelmatch will treat them as identical.
 *
 * @param data    raw RGBA pixel buffer (length = width * height * 4)
 * @param width   image width in pixels
 * @param height  image height in pixels
 * @param regions list of regions to blank out
 */
export function applyMask(
  data: Buffer,
  width: number,
  height: number,
  regions: MaskRegion[],
): void {
  for (const region of regions) {
    const x0 = Math.max(0, Math.floor(region.x));
    const y0 = Math.max(0, Math.floor(region.y));
    const x1 = Math.min(width, Math.floor(region.x + region.width));
    const y1 = Math.min(height, Math.floor(region.y + region.height));
    if (x1 <= x0 || y1 <= y0) continue;
    for (let y = y0; y < y1; y++) {
      const rowStart = (y * width + x0) * 4;
      const rowEnd = (y * width + x1) * 4;
      for (let i = rowStart; i < rowEnd; i += 4) {
        data[i] = 0;     // R
        data[i + 1] = 0; // G
        data[i + 2] = 0; // B
        data[i + 3] = 255; // A — keep fully opaque so identical across runs
      }
    }
  }
}

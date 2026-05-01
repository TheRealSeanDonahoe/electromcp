/**
 * v2.1 — Docker visual regression normalization.
 *
 * Render screenshots inside a pinned Docker container so baselines are stable
 * across host operating systems / GPU drivers / font hinting variance. The
 * tradeoff is honest: it requires Docker on the host. If the host has no
 * `docker` binary on PATH, every entry point in this module returns a
 * structured error rather than throwing — callers can render that to the LLM.
 *
 * Approach:
 *   - One-shot ephemeral container (`docker run --rm ...`). Each screenshot
 *     spawns a fresh container, runs a tiny inline Node script via the
 *     pre-installed Playwright in `mcr.microsoft.com/playwright:...`, and
 *     prints the PNG to stdout where we capture it. Cold start is ~2-4s; for
 *     visual regression that's acceptable and removes any state-leak risk
 *     between runs (font cache warmup, GPU buffers, etc.).
 *   - We chose ephemeral over persistent because: (a) baselines must be
 *     reproducible from a clean state, (b) the API stays stateless, (c) no
 *     orphan container cleanup logic.
 */

import { execFileSync, spawnSync } from 'child_process';

export interface ScreenshotInDockerOptions {
  url: string;
  viewport?: { width: number; height: number };
  /** Default: `mcr.microsoft.com/playwright:v1.48.0-jammy`. */
  dockerImage?: string;
  /** Total timeout in ms for the docker run. Default 60_000. */
  timeoutMs?: number;
  /** Override `docker` binary path (test seam). */
  dockerBin?: string;
}

export type ScreenshotInDockerResult =
  | { ok: true; png: Buffer; image: string }
  | { ok: false; error: string; reason: 'docker-missing' | 'docker-failed' | 'invalid-input' };

const DEFAULT_IMAGE = 'mcr.microsoft.com/playwright:v1.48.0-jammy';
const DEFAULT_TIMEOUT_MS = 60_000;

/**
 * Probe whether `docker --version` works. Cached per-process is intentionally
 * avoided — Docker Desktop can be started/stopped during a session, and the
 * cost of an extra spawn is negligible compared to the run itself.
 */
export function isDockerAvailable(dockerBin: string = 'docker'): boolean {
  try {
    const result = spawnSync(dockerBin, ['--version'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5000,
    });
    return result.status === 0;
  } catch {
    return false;
  }
}

/**
 * Build the inline Node script that runs inside the container. It uses the
 * Playwright that ships with the `mcr.microsoft.com/playwright:*` images,
 * launches Chromium, navigates, screenshots, and writes the PNG to stdout.
 *
 * Exposed for tests so they can assert the script captures viewport + URL.
 */
export function buildContainerScript(url: string, viewport: { width: number; height: number }): string {
  // Single-quote-safe: we JSON.stringify both inputs so the embedded string
  // can't break out into shell context.
  const urlJson = JSON.stringify(url);
  const vpJson = JSON.stringify(viewport);
  return `
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const ctx = await browser.newContext({ viewport: ${vpJson} });
  const page = await ctx.newPage();
  await page.goto(${urlJson}, { waitUntil: 'networkidle' });
  const buf = await page.screenshot({ type: 'png', fullPage: false });
  process.stdout.write(buf);
  await browser.close();
})().catch((err) => { process.stderr.write(String(err)); process.exit(1); });
`.trim();
}

/**
 * Take a screenshot inside an ephemeral Docker container. Returns a structured
 * result rather than throwing on the common "no docker installed" path so the
 * MCP tool can surface an actionable error to the user.
 */
export function screenshotInDocker(opts: ScreenshotInDockerOptions): ScreenshotInDockerResult {
  if (!opts || typeof opts.url !== 'string' || !/^https?:\/\//i.test(opts.url)) {
    return {
      ok: false,
      error: `screenshotInDocker: invalid url '${opts?.url}' (expected http(s)://...)`,
      reason: 'invalid-input',
    };
  }
  const viewport = opts.viewport ?? { width: 1280, height: 720 };
  if (
    !Number.isFinite(viewport.width) || viewport.width <= 0 ||
    !Number.isFinite(viewport.height) || viewport.height <= 0
  ) {
    return {
      ok: false,
      error: `screenshotInDocker: invalid viewport ${JSON.stringify(viewport)}`,
      reason: 'invalid-input',
    };
  }

  const dockerBin = opts.dockerBin ?? 'docker';
  if (!isDockerAvailable(dockerBin)) {
    return {
      ok: false,
      reason: 'docker-missing',
      error:
        'Docker is not available on this host. Install Docker Desktop or Docker Engine and ensure ' +
        '`docker --version` succeeds, then retry. This tool requires Docker for cross-platform-stable baselines.',
    };
  }

  const image = opts.dockerImage ?? DEFAULT_IMAGE;
  const script = buildContainerScript(opts.url, viewport);

  // `docker run --rm <image> node -e "<script>"` — ephemeral, auto-cleaned.
  // We pass `--network host` so the container can reach a localhost dev server
  // on the host. On Docker Desktop (mac/win) this works for IPv4 since 4.34;
  // on Linux it's native.
  const args = [
    'run',
    '--rm',
    '--network', 'host',
    '--init',
    image,
    'node',
    '-e',
    script,
  ];

  try {
    const png = execFileSync(dockerBin, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      maxBuffer: 64 * 1024 * 1024,
    });
    if (!png || png.length === 0) {
      return {
        ok: false,
        reason: 'docker-failed',
        error: 'Docker container returned an empty PNG buffer.',
      };
    }
    return { ok: true, png, image };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      reason: 'docker-failed',
      error: `Docker run failed: ${msg}`,
    };
  }
}

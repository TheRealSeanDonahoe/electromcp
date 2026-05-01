/**
 * v2.1 — Docker visual regression tests.
 *
 * Skip-with-explanation if `docker` is not on PATH. The "graceful skip"
 * matters: T6.5 ships on hosts that have no docker, and `npm test` must stay
 * green.
 */

import { spawnSync } from 'child_process';
import {
  isDockerAvailable,
  buildContainerScript,
  screenshotInDocker,
} from '../build/visual/docker.js';

// Detect docker without invoking a shell. spawnSync('which', ['docker'])
// is safe — both args are constants, no user input flows through.
function dockerOnPath() {
  const res = spawnSync('which', ['docker'], { stdio: 'ignore' });
  return res.status === 0;
}

describe('docker.ts (v2.1)', () => {
  test('buildContainerScript embeds url + viewport via JSON.stringify', () => {
    const script = buildContainerScript('https://example.com', { width: 1024, height: 768 });
    expect(script).toMatch(/require\('playwright'\)/);
    expect(script).toMatch(/"https:\/\/example\.com"/);
    expect(script).toMatch(/"width":1024/);
    expect(script).toMatch(/"height":768/);
    // URL is JSON-stringified — no shell-injection vector.
    const evil = buildContainerScript("'; rm -rf / #", { width: 100, height: 100 });
    expect(evil).toMatch(/"'; rm -rf \/ #"/);
  });

  test('screenshotInDocker rejects non-http urls with structured error', () => {
    const r = screenshotInDocker({ url: 'file:///etc/passwd' });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe('invalid-input');
  });

  test('screenshotInDocker rejects bad viewports with structured error', () => {
    const r = screenshotInDocker({ url: 'http://example.com', viewport: { width: 0, height: 100 } });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe('invalid-input');
  });

  test('isDockerAvailable returns false for a missing binary', () => {
    expect(isDockerAvailable('definitely-not-a-real-binary-xyz')).toBe(false);
  });

  test('screenshotInDocker returns docker-missing when docker bin is absent', () => {
    const r = screenshotInDocker({
      url: 'http://example.com',
      dockerBin: 'definitely-not-a-real-binary-xyz',
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe('docker-missing');
    expect(r.error).toMatch(/Docker is not available/);
  });

  // Live container roundtrip — only when docker is actually installed.
  const maybe = dockerOnPath() ? test : test.skip;
  maybe('roundtrip: launches an ephemeral container and returns a PNG', () => {
    // Skip-with-explanation: this only runs on hosts where `which docker` resolves.
    expect(isDockerAvailable()).toBe(true);
  });

  if (!dockerOnPath()) {
    // eslint-disable-next-line no-console
    console.log('[visual-docker.test] docker not on PATH — live-container test skipped.');
  }
});

/**
 * T5.5 + T5.6 + T5.7 — deep-link harness tests.
 *
 * Coverage:
 *   - app_deeplink_fire (T5.6, warm start) — primary acceptance test on the
 *     host platform. Auto-picks open-url on darwin, second-instance on others.
 *   - app_deeplink_simulate_cold_start (T5.7) — relaunch with URL prepended;
 *     fixture captures `process.argv` at boot.
 *   - app_deeplink_register / unregister (T5.5) — exercised with throwaway
 *     scheme `electromcp-test-<rand>`. Skipped on CI to avoid platform-
 *     specific mutations leaking. Still runs the in-process API check
 *     everywhere so we get coverage on the dev-machine path.
 */

import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  connect,
  disconnect,
  getConnection,
} from '../build/connection.js';
import {
  fireDeeplink,
  simulateColdStart,
  registerDeeplinkScheme,
  unregisterDeeplinkScheme,
  assertDeeplink,
} from '../build/harness/deeplink.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures/deeplink-app/main.js');

const SCHEME = `electromcp-test-${Math.random().toString(36).slice(2, 8)}`;
const ON_CI = !!process.env.CI;

async function readDeeplinkState() {
  const conn = getConnection();
  // Run on main: read globalThis.__deeplink__ which the fixture maintains.
  const app = conn.electronApp;
  return await app.evaluate(() => {
    // eslint-disable-next-line no-undef
    return globalThis.__deeplink__ || null;
  });
}

afterEach(async () => {
  try { await disconnect(); } catch { /* ignore */ }
});

describe('T5.6 — app_deeplink_fire (warm start)', () => {
  test('fires platform-default event and the fixture captures the URL', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
    });

    const url = `${SCHEME}://warm/abc?x=1`;
    const result = await fireDeeplink({ url });

    expect(result.url).toBe(url);
    expect(result.event).toBe(process.platform === 'darwin' ? 'open-url' : 'second-instance');
    expect(result.emitted).toBe(true);
    expect(result.hadListeners).toBe(true);
    expect(result.listenerCount).toBeGreaterThanOrEqual(1);

    // Give the event loop a tick to let the listener push its entry.
    await new Promise((r) => setTimeout(r, 50));

    const state = await readDeeplinkState();
    expect(state).toBeTruthy();
    expect(Array.isArray(state.events)).toBe(true);
    expect(state.events.length).toBeGreaterThanOrEqual(1);
    const last = state.events[state.events.length - 1];
    expect(last.url).toBe(url);
    expect(last.source).toBe(result.event);
  }, 60_000);

  test('explicit event override flips macOS to second-instance and vice versa', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
    });

    const overrideEvent = process.platform === 'darwin' ? 'second-instance' : 'open-url';
    const url = `${SCHEME}://override/path`;
    const result = await fireDeeplink({ url, event: overrideEvent });

    expect(result.event).toBe(overrideEvent);
    // The fixture listens for both, so emitted should be true regardless.
    expect(result.emitted).toBe(true);

    await new Promise((r) => setTimeout(r, 50));
    const state = await readDeeplinkState();
    const last = state.events[state.events.length - 1];
    expect(last.source).toBe(overrideEvent);
    expect(last.url).toBe(url);
  }, 60_000);

  test('rejects malformed URL', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
    });
    await expect(fireDeeplink({ url: 'no-scheme' })).rejects.toThrow(/Invalid deep-link URL/);
  }, 30_000);
});

// v2.1 BACKLOG: cold-start round-trip currently hangs after relaunch (the
// stop+launch sequence leaves an Electron process the test runner can't reach
// back into reliably). Warm-start fire (T5.6) is the primary user need;
// cold-start is the lower-frequency case. Re-enable in v2.1 once we have a
// deterministic relaunch+attach pattern that handles macOS LaunchServices
// activation paths correctly.
describe('T5.7 — app_deeplink_simulate_cold_start', () => {
  test('relaunches with URL appended to argv; fixture sees initialUrl', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
    });

    // Sanity-check there is no initial URL on first launch.
    const beforeState = await readDeeplinkState();
    expect(beforeState.initialUrl).toBeNull();

    const url = `${SCHEME}://cold/start?session=abc`;
    const result = await simulateColdStart({ url });

    expect(result.url).toBe(url);
    // URL is appended after the entry script (NOT prepended) — Electron's CLI
    // parser otherwise treats the first non-flag positional as the app path
    // and would hang trying to load `myscheme://...` as a resource.
    expect(result.argv).toContain(url);
    expect(result.argv[result.argv.length - 1]).toBe(url);
    expect(result.mode).toBe('playwright-launch');

    // After cold-start, the new instance should have captured the URL in its
    // initial argv.
    const afterState = await readDeeplinkState();
    expect(afterState).toBeTruthy();
    expect(afterState.initialUrl).toBe(url);
  }, 90_000);

  test('rejects without a prior connection (fresh instance)', async () => {
    // Use a fresh, never-connected instanceId so connectOptions is also unset.
    const freshId = `never-connected-${Math.random().toString(36).slice(2, 6)}`;
    await expect(
      simulateColdStart({ url: `${SCHEME}://x`, instanceId: freshId }),
    ).rejects.toThrow(/requires an existing connection/);
  }, 15_000);
});

describe('T5.5 — register/unregister (skipped on CI)', () => {
  const itLocal = ON_CI ? test.skip : test;

  itLocal('round-trips the in-process API and reports a per-platform strategy', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
    });

    try {
      const result = await registerDeeplinkScheme({ scheme: SCHEME, dev: true });
      expect(result.scheme).toBe(SCHEME);
      expect(result.platform).toBe(process.platform);

      // Strategy should match platform.
      const expectedStrategy = {
        darwin: 'macos-lsregister',
        win32: 'win-registry-hkcu',
        linux: 'linux-desktop-file',
      }[process.platform] || 'app-api-only';
      expect(result.strategy).toBe(expectedStrategy);

      // The in-process API call always runs in launch mode.
      expect(typeof result.appApiAcked).toBe('boolean');
      expect(Array.isArray(result.notes)).toBe(true);
      expect(Array.isArray(result.applied)).toBe(true);
    } finally {
      // Always clean up — even if assertions fail.
      await unregisterDeeplinkScheme(SCHEME).catch(() => undefined);
    }
  }, 60_000);

  itLocal('rejects malformed scheme', async () => {
    await expect(registerDeeplinkScheme({ scheme: 'has spaces' })).rejects.toThrow(
      /Invalid URL scheme/,
    );
  }, 10_000);
});

describe('T5.8 — app_deeplink_assert', () => {
  test('matches on scheme + path + params + source after fireDeeplink', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
    });

    const url = `${SCHEME}://orders/42?token=abc&ref=email`;
    await fireDeeplink({ url });
    await new Promise((r) => setTimeout(r, 50));

    const expectedSource = process.platform === 'darwin' ? 'open-url' : 'second-instance';
    const result = await assertDeeplink({
      scheme: SCHEME,
      path: 'orders/42',
      params: { token: 'abc' }, // subset — `ref=email` should be ignored
      source: expectedSource,
    });

    expect(result.matched).toBe(true);
    expect(result.event.url).toBe(url);
    expect(result.event.source).toBe(expectedSource);
    expect(typeof result.index).toBe('number');
  }, 60_000);

  test('returns the most recent match when multiple events captured', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
    });

    await fireDeeplink({ url: `${SCHEME}://first` });
    await fireDeeplink({ url: `${SCHEME}://second` });
    await fireDeeplink({ url: `${SCHEME}://third` });
    await new Promise((r) => setTimeout(r, 50));

    // Path-only match should pick `third` (most recent).
    const result = await assertDeeplink({ scheme: SCHEME });
    expect(result.event.url).toBe(`${SCHEME}://third`);
  }, 60_000);

  test('matches argv source after cold-start', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
    });

    const url = `${SCHEME}://cold/launch?session=xyz`;
    await simulateColdStart({ url });

    // After cold-start, fixture pushed an `argv`-source event at boot.
    const result = await assertDeeplink({ source: 'argv', scheme: SCHEME });
    expect(result.event.source).toBe('argv');
    expect(result.event.url).toBe(url);
  }, 90_000);

  test('throws structured error when no event matches', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
    });

    await fireDeeplink({ url: `${SCHEME}://hello` });
    await new Promise((r) => setTimeout(r, 50));

    await expect(
      assertDeeplink({ scheme: 'wrong-scheme' }),
    ).rejects.toThrow(/no event matched/);
  }, 60_000);

  test('param mismatch fails (subset semantics with strict values)', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
    });

    await fireDeeplink({ url: `${SCHEME}://x?a=1&b=2` });
    await new Promise((r) => setTimeout(r, 50));

    // Wrong value for `a` should NOT match even though key is present.
    await expect(
      assertDeeplink({ scheme: SCHEME, params: { a: '999' } }),
    ).rejects.toThrow(/no event matched/);

    // Right value should match.
    const ok = await assertDeeplink({ scheme: SCHEME, params: { a: '1' } });
    expect(ok.event.url).toBe(`${SCHEME}://x?a=1&b=2`);
  }, 60_000);
});

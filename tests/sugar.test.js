/**
 * T2.1 + T2.2 + T2.3 + T2.4 — Spectron-style sugar tools.
 *
 * Coverage:
 *   - electron_clipboard_read / electron_clipboard_write round-trip
 *   - electron_shell_open_external in 'capture' mode (default), 'noop', and
 *     re-entry safety (multiple captures share state).
 *   - electron_app_get_path returns a non-empty string and rejects bad names.
 *   - electron_app_get_metrics returns appMetrics + processMemoryInfo, with
 *     the simpler shape the Spectron sugar promises (no startupMs / recentFps).
 *
 * Uses the existing 'app' fixture so we exercise the real launch path without
 * depending on perf/multi-instance suites.
 */
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { connect, disconnect, getConnection } from '../build/connection.js';
import { registerSugarTools } from '../build/tools/sugar.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures/app/main.js');

function makeFakeServer() {
  const tools = new Map();
  return {
    server: {
      tool(name, _description, _schema, handler) {
        tools.set(name, handler);
      },
    },
    call(name, args) {
      const h = tools.get(name);
      if (!h) throw new Error(`tool not registered: ${name}`);
      return h(args);
    },
    has(name) {
      return tools.has(name);
    },
  };
}

const noopTelemetry = { record: () => {} };

let fake;

beforeAll(async () => {
  await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] });
  fake = makeFakeServer();
  registerSugarTools(fake.server, noopTelemetry);
}, 60_000);

afterAll(async () => {
  // Restore shell.openExternal to its original (defensive — process exits anyway).
  try {
    const conn = getConnection();
    if (conn.electronApp) {
      await conn.electronApp.evaluate(({ shell }) => {
        const SYM = '__electromcp_shell_external__';
        // eslint-disable-next-line no-undef
        const g = globalThis;
        if (g[SYM] && g[SYM].original) {
          // eslint-disable-next-line no-param-reassign
          shell.openExternal = g[SYM].original;
          g[SYM].installed = false;
          g[SYM].captured = [];
        }
      });
    }
  } catch {
    /* ignore */
  }
  try { await disconnect(); } catch { /* ignore */ }
}, 30_000);

function unwrapJson(result) {
  expect(result).toBeDefined();
  expect(result.isError ?? false).toBe(false);
  expect(Array.isArray(result.content)).toBe(true);
  return JSON.parse(result.content[0].text);
}

function unwrapError(result) {
  expect(result).toBeDefined();
  expect(result.isError).toBe(true);
  return JSON.parse(result.content[0].text);
}

test('all four sugar tools are registered', () => {
  expect(fake.has('electron_clipboard_read')).toBe(true);
  expect(fake.has('electron_clipboard_write')).toBe(true);
  expect(fake.has('electron_shell_open_external')).toBe(true);
  expect(fake.has('electron_app_get_path')).toBe(true);
  expect(fake.has('electron_app_get_metrics')).toBe(true);
});

// ---------------------------------------------------------------------------
// T2.1 clipboard
// ---------------------------------------------------------------------------

test('electron_clipboard_write then electron_clipboard_read round-trips text', async () => {
  const text = `electromcp-sugar-${Date.now()}`;
  const wrote = unwrapJson(await fake.call('electron_clipboard_write', { text }));
  expect(wrote).toMatchObject({ written: true, text });

  const read = unwrapJson(await fake.call('electron_clipboard_read', {}));
  expect(read).toEqual({ text });
});

test('electron_clipboard_read returns a string even if clipboard is empty', async () => {
  // Overwrite then clear by writing an empty string.
  unwrapJson(await fake.call('electron_clipboard_write', { text: '' }));
  const read = unwrapJson(await fake.call('electron_clipboard_read', {}));
  expect(typeof read.text).toBe('string');
});

// ---------------------------------------------------------------------------
// T2.2 shell.openExternal
// ---------------------------------------------------------------------------

test('electron_shell_open_external defaults to capture mode and records URL', async () => {
  const url = 'https://example.test/capture-default';
  const out = unwrapJson(await fake.call('electron_shell_open_external', { url }));
  expect(out).toMatchObject({ captured: true, url });
  expect(typeof out.callCount).toBe('number');
  expect(out.callCount).toBeGreaterThanOrEqual(1);
  expect(Array.isArray(out.capturedUrls)).toBe(true);
  expect(out.capturedUrls).toContain(url);
});

test('electron_shell_open_external capture mode accumulates across calls', async () => {
  const u1 = 'https://example.test/capture-1';
  const u2 = 'https://example.test/capture-2';
  const r1 = unwrapJson(await fake.call('electron_shell_open_external', { url: u1, stub: 'capture' }));
  const r2 = unwrapJson(await fake.call('electron_shell_open_external', { url: u2, stub: 'capture' }));
  expect(r1.captured).toBe(true);
  expect(r2.captured).toBe(true);
  // Second call's count must be greater than first — interceptor is sticky.
  expect(r2.callCount).toBeGreaterThan(r1.callCount);
  expect(r2.capturedUrls).toEqual(expect.arrayContaining([u1, u2]));
});

test('electron_shell_open_external noop mode does not append to capture list', async () => {
  // Read current capture state by issuing a capture call first.
  const before = unwrapJson(
    await fake.call('electron_shell_open_external', {
      url: 'https://example.test/before-noop',
      stub: 'capture',
    }),
  );
  const baseline = before.callCount;

  const noopUrl = 'https://example.test/noop-should-not-record';
  const noopOut = unwrapJson(
    await fake.call('electron_shell_open_external', { url: noopUrl, stub: 'noop' }),
  );
  expect(noopOut).toEqual({ stubbed: 'noop', url: noopUrl });

  // A subsequent capture call should report a count = baseline + 1 (only this
  // capture call was recorded; the noop call was silently dropped).
  const after = unwrapJson(
    await fake.call('electron_shell_open_external', {
      url: 'https://example.test/after-noop',
      stub: 'capture',
    }),
  );
  expect(after.capturedUrls).not.toContain(noopUrl);
  // baseline before this test ran can be > 0 because of earlier tests.
  // Only assert: the noop URL is not in the list and the count grew by 1.
  expect(after.callCount).toBe(baseline + 1);
});

// ---------------------------------------------------------------------------
// T2.3 app.getPath
// ---------------------------------------------------------------------------

test('electron_app_get_path returns a non-empty string for a valid name', async () => {
  const out = unwrapJson(await fake.call('electron_app_get_path', { name: 'userData' }));
  expect(out.name).toBe('userData');
  expect(typeof out.path).toBe('string');
  expect(out.path.length).toBeGreaterThan(0);
});

test('electron_app_get_path returns home and temp', async () => {
  const home = unwrapJson(await fake.call('electron_app_get_path', { name: 'home' }));
  const temp = unwrapJson(await fake.call('electron_app_get_path', { name: 'temp' }));
  expect(home.path.length).toBeGreaterThan(0);
  expect(temp.path.length).toBeGreaterThan(0);
});

test('electron_app_get_path rejects an unknown name via zod schema', async () => {
  // The zod enum rejects before our handler runs — so the call throws. The
  // fake server forwards args directly, so capture the throw.
  let threw = false;
  try {
    await fake.call('electron_app_get_path', { name: 'not-a-real-path-name' });
  } catch {
    threw = true;
  }
  // If our fake bypasses zod validation (it does — handlers are called raw),
  // then the handler crosses the eval and Electron throws "Failed to get …".
  // Accept either: a throw OR an isError result.
  if (!threw) {
    const result = await fake.call('electron_app_get_path', { name: 'not-a-real-path-name' });
    expect(result.isError).toBe(true);
  }
});

// ---------------------------------------------------------------------------
// T2.4 app metrics (sugar shape)
// ---------------------------------------------------------------------------

test('electron_app_get_metrics returns appMetrics + processMemoryInfo (no perf-snapshot fluff)', async () => {
  const out = unwrapJson(await fake.call('electron_app_get_metrics', {}));

  // Shape check — Spectron sugar surface, NOT perf snapshot.
  expect(out).toHaveProperty('appMetrics');
  expect(out).toHaveProperty('processMemoryInfo');
  // Confirm we did NOT alias to perf snapshot — these keys must NOT be present.
  expect(out.startupMs).toBeUndefined();
  expect(out.startupTiming).toBeUndefined();
  expect(out.recentFps).toBeUndefined();
  expect(out.collectedAt).toBeUndefined();

  // appMetrics rows have pid + cpu + memory.
  expect(Array.isArray(out.appMetrics)).toBe(true);
  expect(out.appMetrics.length).toBeGreaterThan(0);
  for (const row of out.appMetrics) {
    expect(typeof row.pid).toBe('number');
    expect(typeof row.type).toBe('string');
    expect(typeof row.cpu.percentCPUUsage).toBe('number');
    expect(typeof row.memory.workingSetSize).toBe('number');
  }

  if (out.processMemoryInfo !== null) {
    expect(typeof out.processMemoryInfo.private).toBe('number');
    expect(typeof out.processMemoryInfo.shared).toBe('number');
  }
}, 30_000);

// ---------------------------------------------------------------------------
// Connection guard — sugar tools require launch mode
// ---------------------------------------------------------------------------

test('sugar tools surface a clear error when called without an active connection (negative path)', async () => {
  // We can't easily disconnect mid-suite without breaking other tests; instead,
  // spin up a one-off fake server with no connection present in another instance.
  const lonelyFake = makeFakeServer();
  registerSugarTools(lonelyFake.server, noopTelemetry);
  const result = await lonelyFake.call('electron_clipboard_read', { instanceId: 'no-such-instance' });
  const payload = unwrapError(result);
  // ClassifiedError surfaces under .error and message.
  expect(JSON.stringify(payload)).toMatch(/no.*connection|not.connected/i);
});

/**
 * T4.1 + T4.2 + T4.3 + T4.4 — IPC observability round-trip tests.
 *
 * Coverage:
 *   listen   — install is idempotent; pre-existing handlers get wrapped.
 *   traffic  — invokes through the renderer surface produce events with
 *              cloneSafe diagnostics; channel filter / since narrows results.
 *   mock     — `response` overrides the real handler return value;
 *              `implementation` source string transforms args;
 *              `once: true` mocks consume after one invocation, then fall back.
 *   assert   — passes when called with matching args; calledTimes mismatch
 *              fails with reasons; missing channel fails cleanly.
 *
 * The fixture (tests/fixtures/raw-dev) registers `echo`, `sum`, `throws`
 * handlers BEFORE the recorder installs — exercises the rewrap-existing-
 * handlers code path explicitly.
 */
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { connect, disconnect, getConnection } from '../build/connection.js';
import { registerIpcObserveTools } from '../build/tools/ipc-observe.js';
import { registerIpcInvokeTools } from '../build/tools/ipc-invoke.js';
import { Telemetry } from '../build/telemetry.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures/raw-dev/main.js');

function makeMockServer() {
  const tools = new Map();
  return {
    tool(name, _description, _schema, handler) {
      tools.set(name, handler);
    },
    call(name, args) {
      const h = tools.get(name);
      if (!h) throw new Error(`tool ${name} not registered`);
      return h(args);
    },
  };
}

function parseToolText(result) {
  expect(Array.isArray(result.content)).toBe(true);
  expect(result.content[0]).toBeDefined();
  return JSON.parse(result.content[0].text);
}

/**
 * Reset recorder state between tests so cross-test contamination doesn't
 * accidentally pass an assertion. Uses electronApp.evaluate to clear the
 * global container — cheaper than tearing the whole app down per-test.
 */
async function clearRecorder() {
  const conn = getConnection();
  if (!conn.electronApp) return;
  await conn.electronApp.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g = globalThis;
    if (g.__electromcp_ipc_recorder__) {
      g.__electromcp_ipc_recorder__.events.length = 0;
      g.__electromcp_ipc_recorder__.seq = 0;
      g.__electromcp_ipc_recorder__.mocks.clear();
    }
  });
}

describe('electron_ipc_listen + traffic + mock + assert (T4.1–T4.4)', () => {
  let server;

  beforeAll(async () => {
    await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] });
    server = makeMockServer();
    registerIpcObserveTools(server, new Telemetry());
    // Also register invoke tools — we drive traffic through them.
    registerIpcInvokeTools(server, new Telemetry());
  }, 60_000);

  afterAll(async () => {
    try {
      await disconnect();
    } catch {
      /* ignore */
    }
  });

  // -------------------------------------------------------------------------
  // T4.1 — electron_ipc_listen
  // -------------------------------------------------------------------------

  test('listen: installs recorder and wraps pre-existing handlers', async () => {
    const result = await server.call('electron_ipc_listen', {});
    expect(result.isError ?? false).toBe(false);
    const body = parseToolText(result);
    expect(body.listening).toBe(true);
    expect(typeof body.recorderId).toBe('string');
    // The fixture registered echo/sum/throws BEFORE we listened.
    // existingHandlersWrapped must be ≥ 3.
    expect(body.existingHandlersWrapped).toBeGreaterThanOrEqual(3);
  }, 30_000);

  test('listen: second call is a no-op (idempotent)', async () => {
    const result = await server.call('electron_ipc_listen', {});
    const body = parseToolText(result);
    expect(body.listening).toBe(true);
    expect(body.installedNow).toBe(false);
  }, 30_000);

  // -------------------------------------------------------------------------
  // T4.2 — electron_ipc_traffic
  // -------------------------------------------------------------------------

  test('traffic: invoke calls produce events with cloneSafe diagnostics', async () => {
    await clearRecorder();
    // Drive traffic through the existing invoke tool (which goes through
    // the wrapped ipcMain.handle).
    await server.call('electron_ipc_invoke_main', { channel: 'echo', args: ['hi'] });
    await server.call('electron_ipc_invoke_main', { channel: 'sum', args: [1, 2, 3] });

    const result = parseToolText(await server.call('electron_ipc_traffic', {}));
    expect(result.installed).toBe(true);
    expect(result.events.length).toBeGreaterThanOrEqual(2);

    const echoEvent = result.events.find((e) => e.channel === 'echo');
    expect(echoEvent).toBeDefined();
    expect(echoEvent.kind).toBe('invoke');
    expect(echoEvent.args).toEqual(['hi']);
    expect(echoEvent.returnValue).toBe('hi');
    expect(typeof echoEvent.durationMs).toBe('number');
    expect(echoEvent.diagnostics.cloneSafe).toBe(true);
    expect(echoEvent.diagnostics.hasTransferable).toBe(false);
    expect(echoEvent.diagnostics.payloadBytes).toBeGreaterThan(0);

    const sumEvent = result.events.find((e) => e.channel === 'sum');
    expect(sumEvent.returnValue).toBe(6);
  }, 30_000);

  test('traffic: channel filter narrows results', async () => {
    await clearRecorder();
    await server.call('electron_ipc_invoke_main', { channel: 'echo', args: ['a'] });
    await server.call('electron_ipc_invoke_main', { channel: 'sum', args: [1, 1] });
    await server.call('electron_ipc_invoke_main', { channel: 'echo', args: ['b'] });

    const filtered = parseToolText(
      await server.call('electron_ipc_traffic', { channel: 'echo' }),
    );
    expect(filtered.events.length).toBe(2);
    for (const e of filtered.events) {
      expect(e.channel).toBe('echo');
    }
  }, 30_000);

  test('traffic: handler errors are recorded with error message', async () => {
    await clearRecorder();
    // The `throws` handler raises 'handler boom' — the invoke tool propagates
    // the error as isError=true, but the recorder still captures the call.
    await server.call('electron_ipc_invoke_main', { channel: 'throws', args: [] });

    const result = parseToolText(
      await server.call('electron_ipc_traffic', { channel: 'throws' }),
    );
    expect(result.events.length).toBeGreaterThanOrEqual(1);
    const evt = result.events[result.events.length - 1];
    expect(evt.error).toBeDefined();
    expect(String(evt.error)).toContain('handler boom');
  }, 30_000);

  // -------------------------------------------------------------------------
  // T4.3 — electron_ipc_mock
  // -------------------------------------------------------------------------

  test('mock: response overrides handler return value', async () => {
    await clearRecorder();
    const mockRes = parseToolText(
      await server.call('electron_ipc_mock', {
        channel: 'echo',
        response: { stubbed: true, who: 'mock' },
      }),
    );
    expect(mockRes.ok).toBe(true);
    expect(mockRes.hasPersistent).toBe(true);

    const invokeRes = parseToolText(
      await server.call('electron_ipc_invoke_main', { channel: 'echo', args: ['real'] }),
    );
    expect(invokeRes.value).toEqual({ stubbed: true, who: 'mock' });

    // Clean up the persistent mock so later tests aren't poisoned.
    await server.call('electron_ipc_mock', { channel: 'echo' });
  }, 30_000);

  test('mock: implementation transforms args', async () => {
    await clearRecorder();
    await server.call('electron_ipc_mock', {
      channel: 'sum',
      implementation: '(...nums) => nums.reduce((a, b) => a + b, 100)',
    });
    const result = parseToolText(
      await server.call('electron_ipc_invoke_main', { channel: 'sum', args: [1, 2, 3] }),
    );
    // 100 + 1 + 2 + 3 = 106 (mocked impl base bias +100).
    expect(result.value).toBe(106);

    await server.call('electron_ipc_mock', { channel: 'sum' });
  }, 30_000);

  test('mock: once is consumed exactly once then falls back', async () => {
    await clearRecorder();
    await server.call('electron_ipc_mock', {
      channel: 'echo',
      response: 'ONCE',
      once: true,
    });

    const first = parseToolText(
      await server.call('electron_ipc_invoke_main', { channel: 'echo', args: ['real'] }),
    );
    expect(first.value).toBe('ONCE');

    const second = parseToolText(
      await server.call('electron_ipc_invoke_main', { channel: 'echo', args: ['real'] }),
    );
    // Falls back to the real handler, which echoes its input.
    expect(second.value).toBe('real');
  }, 30_000);

  // -------------------------------------------------------------------------
  // T4.4 — electron_ipc_assert
  // -------------------------------------------------------------------------

  test('assert: passes for a recorded call with matching args', async () => {
    await clearRecorder();
    await server.call('electron_ipc_invoke_main', { channel: 'echo', args: ['ping'] });

    const out = parseToolText(
      await server.call('electron_ipc_assert', {
        channel: 'echo',
        calledWith: ['ping'],
      }),
    );
    expect(out.passed).toBe(true);
    expect(out.matches).toBe(1);
    expect(out.calls).toBe(1);
  }, 30_000);

  test('assert: calledTimes mismatch fails with reason', async () => {
    await clearRecorder();
    await server.call('electron_ipc_invoke_main', { channel: 'echo', args: ['x'] });
    await server.call('electron_ipc_invoke_main', { channel: 'echo', args: ['y'] });

    const out = parseToolText(
      await server.call('electron_ipc_assert', {
        channel: 'echo',
        calledTimes: 5,
      }),
    );
    expect(out.passed).toBe(false);
    expect(out.calls).toBe(2);
    expect(out.reasons.join(' ')).toContain('calledTimes');
  }, 30_000);

  test('assert: never-called channel fails cleanly', async () => {
    await clearRecorder();
    const out = parseToolText(
      await server.call('electron_ipc_assert', {
        channel: '__never_called_channel__',
      }),
    );
    expect(out.passed).toBe(false);
    expect(out.calls).toBe(0);
    expect(out.reasons.join(' ')).toContain('never called');
  }, 30_000);
});

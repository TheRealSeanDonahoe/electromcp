/**
 * T4.5 — IPC traffic replay round-trip tests.
 *
 * Coverage:
 *   replay: invoke events from a trace file prime the mock store so that
 *           subsequent invokes return the captured values in order.
 *   replay: on/emit events fire ipcMain.emit at scheduled times — the
 *           recorder's emit-wrapper picks them up so we can assert order
 *           and args via the traffic stream.
 *   replay: channels whitelist drops non-matching events from the plan.
 *   replay: bare IpcEvent[] trace files load identically to the full
 *           traffic-response shape.
 *   replay: speed=0 collapses delays for deterministic CI replay.
 *
 * Strategy: record traffic against the raw-dev fixture, write JSON to a
 * tmp file, clear the recorder, replay the trace, then assert via the
 * existing electron_ipc_traffic + electron_ipc_invoke_main tools that the
 * replayed handlers received the same args in the same order.
 */
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { promises as fs } from 'fs';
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

/**
 * Install a one-shot ipcMain.on listener inside main and report whether it
 * fired with the expected args. Used to verify on/emit replay.
 */
async function installEmitProbe(channel) {
  const conn = getConnection();
  await conn.electronApp.evaluate(
    ({ ipcMain }, ch) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const g = globalThis;
      g.__electromcp_replay_probe__ = g.__electromcp_replay_probe__ || {};
      g.__electromcp_replay_probe__[ch] = [];
      ipcMain.on(ch, (_event, ...args) => {
        g.__electromcp_replay_probe__[ch].push(args);
      });
    },
    channel,
  );
}

async function readEmitProbe(channel) {
  const conn = getConnection();
  return conn.electronApp.evaluate((_, ch) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g = globalThis;
    return (g.__electromcp_replay_probe__ && g.__electromcp_replay_probe__[ch]) || [];
  }, channel);
}

describe('electron_ipc_replay (T4.5)', () => {
  let server;
  let tmpDir;

  beforeAll(async () => {
    await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] });
    server = makeMockServer();
    registerIpcObserveTools(server, new Telemetry());
    registerIpcInvokeTools(server, new Telemetry());
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'electromcp-replay-'));
    await server.call('electron_ipc_listen', {});
  }, 60_000);

  afterAll(async () => {
    try {
      await fs.rm(tmpDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    try {
      await disconnect();
    } catch {
      /* ignore */
    }
  });

  // -------------------------------------------------------------------------
  // Round-trip: record invokes → write file → clear → replay → assert order.
  // -------------------------------------------------------------------------
  test('invoke events replay through the mock store in captured order', async () => {
    await clearRecorder();
    // Drive 4 calls so we can verify FIFO ordering of the mock-once queue.
    await server.call('electron_ipc_invoke_main', { channel: 'echo', args: ['first'] });
    await server.call('electron_ipc_invoke_main', { channel: 'sum', args: [10, 20] });
    await server.call('electron_ipc_invoke_main', { channel: 'echo', args: ['second'] });
    await server.call('electron_ipc_invoke_main', { channel: 'sum', args: [1, 2, 3] });

    const traffic = parseToolText(await server.call('electron_ipc_traffic', {}));
    expect(traffic.events.length).toBe(4);
    const tracePath = path.join(tmpDir, 'invoke-trace.json');
    await fs.writeFile(tracePath, JSON.stringify(traffic, null, 2), 'utf8');

    await clearRecorder();

    const replayRes = parseToolText(
      await server.call('electron_ipc_replay', { traceFile: tracePath, speed: 0 }),
    );
    expect(replayRes.scheduled).toBe(4);
    expect(replayRes.invokesPrimed).toBe(4);
    expect(replayRes.emitsDispatched).toBe(0);
    expect(replayRes.skipped).toBe(0);

    // The mock store now has 2 queued responses on `echo` and 2 on `sum`.
    // Drive the same call sequence — every invoke should see the captured
    // returnValue, NOT the live handler's output. (Live `echo` echoes input;
    // we'll send a different input to prove the mock fired.)
    const e1 = parseToolText(
      await server.call('electron_ipc_invoke_main', { channel: 'echo', args: ['DIFFERENT_1'] }),
    );
    const s1 = parseToolText(
      await server.call('electron_ipc_invoke_main', { channel: 'sum', args: [99, 99] }),
    );
    const e2 = parseToolText(
      await server.call('electron_ipc_invoke_main', { channel: 'echo', args: ['DIFFERENT_2'] }),
    );
    const s2 = parseToolText(
      await server.call('electron_ipc_invoke_main', { channel: 'sum', args: [99, 99] }),
    );
    expect(e1.value).toBe('first');
    expect(s1.value).toBe(30); // 10 + 20
    expect(e2.value).toBe('second');
    expect(s2.value).toBe(6); // 1 + 2 + 3

    // The next invoke (queue drained) falls back to the real handler.
    const fallback = parseToolText(
      await server.call('electron_ipc_invoke_main', { channel: 'echo', args: ['LIVE'] }),
    );
    expect(fallback.value).toBe('LIVE');
  }, 60_000);

  // -------------------------------------------------------------------------
  // on/emit replay: schedule emits via ipcMain.emit and verify a probe
  // listener observed the same args in order.
  // -------------------------------------------------------------------------
  test('emit events fire ipcMain.emit and reach a live listener with same args', async () => {
    await clearRecorder();
    await installEmitProbe('replay-target');

    // Fabricate a trace by hand — bare IpcEvent[] form is also accepted.
    const trace = [
      { timestamp: 1000, seq: 1, kind: 'emit', channel: 'replay-target', args: ['alpha', 1], diagnostics: { cloneSafe: true, hasTransferable: false, payloadBytes: 0 } },
      { timestamp: 1010, seq: 2, kind: 'emit', channel: 'replay-target', args: ['beta', 2], diagnostics: { cloneSafe: true, hasTransferable: false, payloadBytes: 0 } },
      { timestamp: 1020, seq: 3, kind: 'emit', channel: 'replay-target', args: ['gamma', 3], diagnostics: { cloneSafe: true, hasTransferable: false, payloadBytes: 0 } },
    ];
    const tracePath = path.join(tmpDir, 'emit-trace.json');
    await fs.writeFile(tracePath, JSON.stringify(trace), 'utf8');

    const replayRes = parseToolText(
      await server.call('electron_ipc_replay', { traceFile: tracePath, speed: 0 }),
    );
    expect(replayRes.scheduled).toBe(3);
    expect(replayRes.emitsDispatched).toBe(3);
    expect(replayRes.invokesPrimed).toBe(0);

    const observed = await readEmitProbe('replay-target');
    expect(observed).toEqual([
      ['alpha', 1],
      ['beta', 2],
      ['gamma', 3],
    ]);
  }, 30_000);

  // -------------------------------------------------------------------------
  // channels whitelist
  // -------------------------------------------------------------------------
  test('channels filter drops non-matching events from the plan', async () => {
    await clearRecorder();
    await server.call('electron_ipc_invoke_main', { channel: 'echo', args: ['kept'] });
    await server.call('electron_ipc_invoke_main', { channel: 'sum', args: [1, 2] });
    await server.call('electron_ipc_invoke_main', { channel: 'echo', args: ['also-kept'] });

    const traffic = parseToolText(await server.call('electron_ipc_traffic', {}));
    const tracePath = path.join(tmpDir, 'filter-trace.json');
    await fs.writeFile(tracePath, JSON.stringify(traffic), 'utf8');

    await clearRecorder();
    const replayRes = parseToolText(
      await server.call('electron_ipc_replay', {
        traceFile: tracePath,
        channels: ['echo'],
        speed: 0,
      }),
    );
    expect(replayRes.scheduled).toBe(2);
    expect(replayRes.invokesPrimed).toBe(2);
    expect(replayRes.skipped).toBe(1);
    expect(replayRes.plan.every((p) => p.channel === 'echo')).toBe(true);

    // Confirm: replay only primed echo. A sum invoke should NOT see a mock.
    const sumRes = parseToolText(
      await server.call('electron_ipc_invoke_main', { channel: 'sum', args: [4, 5] }),
    );
    expect(sumRes.value).toBe(9); // real handler ran (no mock primed)

    const echoRes = parseToolText(
      await server.call('electron_ipc_invoke_main', { channel: 'echo', args: ['live'] }),
    );
    expect(echoRes.value).toBe('kept'); // first queued mock fires
  }, 60_000);

  // -------------------------------------------------------------------------
  // empty / non-matching trace handling
  // -------------------------------------------------------------------------
  test('trace with zero matching events returns scheduled=0 with a note', async () => {
    const tracePath = path.join(tmpDir, 'empty-trace.json');
    await fs.writeFile(tracePath, JSON.stringify({ events: [] }), 'utf8');

    const replayRes = parseToolText(
      await server.call('electron_ipc_replay', { traceFile: tracePath }),
    );
    expect(replayRes.scheduled).toBe(0);
    expect(replayRes.invokesPrimed).toBe(0);
    expect(replayRes.emitsDispatched).toBe(0);
    expect(typeof replayRes.note).toBe('string');
  }, 30_000);
});

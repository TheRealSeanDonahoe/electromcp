/**
 * T1.10 — `electron_ipc_invoke_main` + `electron_ipc_invoke_renderer` round-trip.
 *
 * Coverage:
 *   1. invoke_main: registered channel returns the handler value
 *   2. invoke_main: unregistered channel returns isError=true with a clear error
 *   3. invoke_main: handler that throws is surfaced as isError=true
 *   4. invoke_renderer: drives ipcRenderer.invoke through contextBridge bridge
 *   5. invoke_renderer: round-trips numbers, strings, arrays, plain objects
 *
 * The fixture (tests/fixtures/raw-dev) registers `echo`, `sum`, `throws`
 * handlers in main.js, and exposes `window.electron.ipcRenderer.invoke` via
 * a preload script.
 */
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { connect, disconnect } from '../build/connection.js';
import { registerIpcInvokeTools } from '../build/tools/ipc-invoke.js';
import { Telemetry } from '../build/telemetry.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures/raw-dev/main.js');

// ---------------------------------------------------------------------------
// Minimal mock server that captures registered tool handlers so tests can
// invoke them directly with raw arg objects (mirrors the MCP runtime call
// path: validate→handler→ToolResult).
// ---------------------------------------------------------------------------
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

describe('electron_ipc_invoke_main + _renderer (T1.10)', () => {
  let server;

  beforeAll(async () => {
    await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] });
    server = makeMockServer();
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
  // electron_ipc_invoke_main
  // -------------------------------------------------------------------------

  test('invoke_main: registered channel returns handler value', async () => {
    const result = await server.call('electron_ipc_invoke_main', {
      channel: 'echo',
      args: ['hello'],
    });
    expect(result.isError ?? false).toBe(false);
    const body = parseToolText(result);
    expect(body.channel).toBe('echo');
    expect(body.value).toBe('hello');
  }, 30_000);

  test('invoke_main: unregistered channel returns isError=true', async () => {
    const result = await server.call('electron_ipc_invoke_main', {
      channel: '__definitely_not_registered__',
      args: [],
    });
    expect(result.isError).toBe(true);
    const body = parseToolText(result);
    // The classified error payload includes a message mentioning the channel.
    const text = JSON.stringify(body);
    expect(text).toContain('__definitely_not_registered__');
  }, 30_000);

  test('invoke_main: handler that throws is surfaced as isError', async () => {
    const result = await server.call('electron_ipc_invoke_main', {
      channel: 'throws',
      args: [],
    });
    expect(result.isError).toBe(true);
    const body = parseToolText(result);
    expect(JSON.stringify(body)).toContain('handler boom');
  }, 30_000);

  test('invoke_main: args round-trip (numbers, strings, objects, arrays)', async () => {
    // sum(1, 2, 3, 4) → 10
    const sumRes = parseToolText(
      await server.call('electron_ipc_invoke_main', {
        channel: 'sum',
        args: [1, 2, 3, 4],
      }),
    );
    expect(sumRes.value).toBe(10);

    // echo with a plain object
    const objRes = parseToolText(
      await server.call('electron_ipc_invoke_main', {
        channel: 'echo',
        args: [{ a: 1, b: 'two', c: [3, 4] }],
      }),
    );
    expect(objRes.value).toEqual({ a: 1, b: 'two', c: [3, 4] });

    // echo with an array
    const arrRes = parseToolText(
      await server.call('electron_ipc_invoke_main', {
        channel: 'echo',
        args: [['a', 'b', 'c']],
      }),
    );
    expect(arrRes.value).toEqual(['a', 'b', 'c']);
  }, 30_000);

  // -------------------------------------------------------------------------
  // electron_ipc_invoke_renderer
  // -------------------------------------------------------------------------

  test('invoke_renderer: returns the value resolved by ipcMain.handle', async () => {
    const result = await server.call('electron_ipc_invoke_renderer', {
      channel: 'echo',
      args: ['from-renderer'],
    });
    expect(result.isError ?? false).toBe(false);
    const body = parseToolText(result);
    expect(body.channel).toBe('echo');
    expect(body.value).toBe('from-renderer');
  }, 30_000);

  test('invoke_renderer: round-trips numbers, strings, arrays, plain objects', async () => {
    const sum = parseToolText(
      await server.call('electron_ipc_invoke_renderer', {
        channel: 'sum',
        args: [10, 20, 30],
      }),
    );
    expect(sum.value).toBe(60);

    const obj = parseToolText(
      await server.call('electron_ipc_invoke_renderer', {
        channel: 'echo',
        args: [{ nested: { ok: true, n: 42 } }],
      }),
    );
    expect(obj.value).toEqual({ nested: { ok: true, n: 42 } });

    const arr = parseToolText(
      await server.call('electron_ipc_invoke_renderer', {
        channel: 'echo',
        args: [[1, 'two', { three: 3 }]],
      }),
    );
    expect(arr.value).toEqual([1, 'two', { three: 3 }]);
  }, 30_000);
});

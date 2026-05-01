/**
 * T5.3 — app_update_assert_called test.
 *
 * Drives the registered MCP tool via a tiny in-process harness (the same
 * pattern other tools use): we instantiate a server-shaped `tool` collector,
 * call `registerUpdateTools`, then invoke the captured handler directly with
 * the same JSON shape an MCP client would send. This avoids spinning up a
 * stdio transport while still verifying the actual registered tool — not just
 * the underlying server primitive.
 *
 * Coverage (5 cases):
 *   1. Match by url substring → asserts pass + returns matching entries.
 *   2. Match by channel inferred from `?channel=beta` query.
 *   3. Match by header substring (e.g. user-agent).
 *   4. `times: N` enforces minimum count — fails when fewer matches exist.
 *   5. No-server case throws a ClassifiedError.
 */
import http from 'http';
import { FakeUpdateServer, getServer, setServer } from '../build/harness/update-server.js';
import { registerUpdateTools } from '../build/tools/update.js';

function fetchText(url, headers = {}) {
  return new Promise((resolve, reject) => {
    http.get(url, { headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () =>
        resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }),
      );
      res.on('error', reject);
    }).on('error', reject);
  });
}

/** Capture registered tools so tests can call them directly. */
function makeToolHarness() {
  const tools = new Map();
  const fakeServer = {
    tool: (name, _description, _schema, handler) => {
      tools.set(name, handler);
    },
  };
  const fakeTelemetry = { record: () => {} };
  registerUpdateTools(fakeServer, fakeTelemetry);
  return {
    call: async (name, args = {}) => {
      const h = tools.get(name);
      if (!h) throw new Error(`Tool ${name} not registered`);
      const r = await h(args);
      // jsonResult / errorResult both return ToolResult with content[0].text.
      const text = r?.content?.[0]?.text;
      const parsed = text ? JSON.parse(text) : null;
      return { result: r, parsed, isError: !!r?.isError };
    },
  };
}

describe('app_update_assert_called', () => {
  let server;
  let tools;

  beforeAll(() => {
    tools = makeToolHarness();
  });

  beforeEach(async () => {
    // Stop any leftover singleton.
    const prior = getServer();
    if (prior) {
      await prior.stop().catch(() => undefined);
      setServer(null);
    }
    server = new FakeUpdateServer();
    const { url } = await server.start({ version: '1.0.0' });
    setServer(server);
    server._url = url;
  });

  afterEach(async () => {
    if (server) {
      await server.stop();
      setServer(null);
      server = null;
    }
  });

  test('matches by url substring and returns matched entries', async () => {
    await fetchText(`${server._url}/latest.yml`);
    await fetchText(`${server._url}/latest-mac.yml`);

    const { parsed, isError } = await tools.call('app_update_assert_called', {
      url: 'latest',
    });
    expect(isError).toBe(false);
    expect(parsed.matched).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(parsed.requests)).toBe(true);
    expect(parsed.requests.every((r) => r.path.includes('latest'))).toBe(true);

    // Tighter substring match still works.
    const exact = await tools.call('app_update_assert_called', { url: '/latest.yml' });
    expect(exact.isError).toBe(false);
    expect(exact.parsed.matched).toBe(1);
  });

  test('matches by channel inferred from ?channel=beta query', async () => {
    await fetchText(`${server._url}/latest.yml?channel=beta`);
    await fetchText(`${server._url}/latest.yml`);

    const beta = await tools.call('app_update_assert_called', { channel: 'beta' });
    expect(beta.isError).toBe(false);
    expect(beta.parsed.matched).toBe(1);
    expect(beta.parsed.requests[0].url).toContain('channel=beta');

    const latest = await tools.call('app_update_assert_called', { channel: 'latest' });
    expect(latest.isError).toBe(false);
    expect(latest.parsed.matched).toBe(1);
  });

  test('matches by header substring (user-agent)', async () => {
    await fetchText(`${server._url}/latest.yml`, { 'User-Agent': 'electromcp-test/9.9' });

    const { parsed, isError } = await tools.call('app_update_assert_called', {
      headers: { 'user-agent': 'electromcp-test' },
    });
    expect(isError).toBe(false);
    expect(parsed.matched).toBeGreaterThanOrEqual(1);
    expect(parsed.requests[0].headers['user-agent']).toContain('electromcp-test');
  });

  test('throws a ClassifiedError when count is below `times`', async () => {
    await fetchText(`${server._url}/latest.yml`);

    const { parsed, isError } = await tools.call('app_update_assert_called', {
      url: 'latest.yml',
      times: 5,
    });
    // errorResult wraps ClassifiedError into { error, message, hint }.
    expect(isError).toBe(true);
    expect(parsed.error).toBe('invalid_input');
    expect(parsed.message).toMatch(/expected at least 5/);
  });

  test('throws when no server is running', async () => {
    // Tear down so the singleton is null.
    await server.stop();
    setServer(null);
    server = null;

    const { parsed, isError } = await tools.call('app_update_assert_called', { url: '/' });
    expect(isError).toBe(true);
    expect(parsed.error).toBe('invalid_input');
    expect(parsed.message).toMatch(/No update server running/);
  });
});

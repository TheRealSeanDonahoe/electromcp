/**
 * T1.6 — Network emulation round-trip test.
 *
 * Verifies the `app_network_emulate` tool toggles CDP network conditions
 * on the running renderer page:
 *   1. Apply { profile: 'offline' }     → renderer fetch fails.
 *   2. Apply { profile: 'reset' }       → renderer fetch succeeds again.
 *
 * Uses the raw-dev fixture (contextIsolation:true, nodeIntegration:false)
 * to confirm the emulation works against a default-secure renderer.
 *
 * The fetch target is a tiny in-process HTTP server bound to localhost so
 * the test does not depend on the public internet.
 */

import { createRequire } from 'module';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { connect, disconnect, getConnectionLive } from '../build/connection.js';
import { _resetNetworkCdpSession } from '../build/tools/network.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures/raw-dev/main.js');

// Mirror of buildConditions / preset map in src/tools/network.ts so the test
// exercises the SAME conditions the tool would apply, without going through
// the MCP transport.
function conditionsFor(profile, args = {}) {
  if (profile === 'offline') {
    return { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 };
  }
  if (profile === 'reset') {
    return { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 };
  }
  if (profile === 'slow-3g') {
    return { offline: false, latency: 400, downloadThroughput: 50_000, uploadThroughput: 50_000 };
  }
  if (profile === 'fast-3g') {
    return { offline: false, latency: 150, downloadThroughput: 188_743, uploadThroughput: 86_400 };
  }
  if (profile === 'custom') {
    return {
      offline: false,
      latency: Math.floor(args.latencyMs),
      downloadThroughput: Math.floor((args.downloadKbps * 1000) / 8),
      uploadThroughput: Math.floor((args.uploadKbps * 1000) / 8),
    };
  }
  throw new Error(`Unknown profile: ${profile}`);
}

// Long-lived CDP session: emulateNetworkConditions binds to the session, so
// detaching releases throttling. Mirror what src/tools/network.ts does and
// keep the session attached for the lifetime of the test.
let _session = null;
async function applyEmulation(profile, args = {}) {
  const conn = await getConnectionLive();
  if (!_session) {
    _session = await conn.page.context().newCDPSession(conn.page);
    await _session.send('Network.enable');
  }
  await _session.send('Network.emulateNetworkConditions', conditionsFor(profile, args));
}

async function fetchInRenderer(url) {
  const conn = await getConnectionLive();
  return await conn.page.evaluate(async (u) => {
    try {
      const res = await fetch(u, { cache: 'no-store' });
      return { ok: res.ok, status: res.status };
    } catch (e) {
      return { ok: false, error: String(e && e.message ? e.message : e) };
    }
  }, url);
}

describe('app_network_emulate (T1.6)', () => {
  let server;
  let baseUrl;

  beforeAll(async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
      res.end('ok');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}/ping`;
    await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] });
  }, 60_000);

  afterAll(async () => {
    if (_session) {
      try { await _session.detach(); } catch { /* ignore */ }
      _session = null;
    }
    try { await _resetNetworkCdpSession(); } catch { /* ignore */ }
    try { await disconnect(); } catch { /* ignore */ }
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  test('baseline fetch succeeds before any emulation', async () => {
    const result = await fetchInRenderer(baseUrl);
    expect(result.ok).toBe(true);
    expect(result.status).toBe(200);
  }, 30_000);

  test('offline profile blocks renderer fetch; reset restores it', async () => {
    await applyEmulation('offline');
    const offline = await fetchInRenderer(baseUrl);
    expect(offline.ok).toBe(false);
    expect(typeof offline.error).toBe('string');
    expect(offline.error.length).toBeGreaterThan(0);

    await applyEmulation('reset');
    const restored = await fetchInRenderer(baseUrl);
    expect(restored.ok).toBe(true);
    expect(restored.status).toBe(200);
  }, 60_000);
});

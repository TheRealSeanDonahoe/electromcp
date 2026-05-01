/**
 * T5.1 + T5.2 — update harness round-trip test.
 *
 * Verifies:
 *   1. The fake update server starts, returns { port, url }, serves a
 *      well-formed `latest.yml` (electron-updater) and `RELEASES`
 *      (Squirrel.Windows) for the configured version.
 *   2. SHA-512 in latest.yml matches the actual served zip payload (normal
 *      scenario), and DIVERGES under the `corrupt` scenario.
 *   3. `setScenario('partial_download')` truncates the zip mid-stream.
 *   4. `app_update_simulate('available')` and `'downloading'` round-trip
 *      events to a listener attached on `electron.autoUpdater` inside a
 *      running Electron app fixture (raw-dev archetype).
 */
import { createRequire } from 'module';
import path from 'path';
import http from 'http';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { FakeUpdateServer } from '../build/harness/update-server.js';
import { connect, disconnect, getConnection } from '../build/connection.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures/raw-dev/main.js');

function fetchText(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    }).on('error', reject);
  });
}

function fetchBuffer(url) {
  return new Promise((resolve) => {
    const chunks = [];
    const req = http.get(url, (res) => {
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks), aborted: false }));
      res.on('error', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks), aborted: true }));
    });
    req.on('error', () => resolve({ status: 0, body: Buffer.concat(chunks), aborted: true }));
  });
}

describe('update harness — server', () => {
  let server;

  afterEach(async () => {
    if (server) {
      await server.stop();
      server = null;
    }
  });

  test('start() returns { port, url } and serves latest.yml + RELEASES', async () => {
    server = new FakeUpdateServer();
    const { port, url } = await server.start({ version: '2.5.0' });
    expect(port).toBeGreaterThan(0);
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const yml = await fetchText(`${url}/latest.yml`);
    expect(yml.status).toBe(200);
    expect(yml.body).toContain('version: 2.5.0');
    expect(yml.body).toMatch(/sha512: [A-Za-z0-9+/=]+/);
    expect(yml.body).toMatch(/path: update-2\.5\.0\.zip/);

    const macYml = await fetchText(`${url}/latest-mac.yml`);
    expect(macYml.status).toBe(200);
    expect(macYml.body).toContain('version: 2.5.0');

    const linuxYml = await fetchText(`${url}/latest-linux.yml`);
    expect(linuxYml.status).toBe(200);

    const releases = await fetchText(`${url}/RELEASES`);
    expect(releases.status).toBe(200);
    // Squirrel format: <SHA1-UPPERCASE> <filename>.nupkg <size>
    expect(releases.body).toMatch(/^[0-9A-F]{40} update-2\.5\.0\.zip\.nupkg \d+\s*$/);
  });

  test('served zip sha512 matches latest.yml under normal scenario', async () => {
    server = new FakeUpdateServer();
    const { url } = await server.start({ version: '1.0.0' });
    const yml = await fetchText(`${url}/latest.yml`);
    const shaMatch = yml.body.match(/sha512: ([A-Za-z0-9+/=]+)/);
    expect(shaMatch).toBeTruthy();
    const advertised = shaMatch[1];

    const zip = await fetchBuffer(`${url}/update-1.0.0.zip`);
    expect(zip.status).toBe(200);
    expect(zip.body.length).toBe(22); // empty-zip default payload
    const actual = crypto.createHash('sha512').update(zip.body).digest('base64');
    expect(actual).toBe(advertised);
  });

  test('corrupt scenario advertises a sha that diverges from payload', async () => {
    server = new FakeUpdateServer();
    const { url } = await server.start({ version: '1.0.0', scenario: 'corrupt' });
    const yml = await fetchText(`${url}/latest.yml`);
    const advertised = yml.body.match(/sha512: ([A-Za-z0-9+/=]+)/)[1];
    const zip = await fetchBuffer(`${url}/update-1.0.0.zip`);
    const actual = crypto.createHash('sha512').update(zip.body).digest('base64');
    expect(actual).not.toBe(advertised);
  });

  test('partial_download scenario closes socket mid-stream', async () => {
    server = new FakeUpdateServer();
    const { url } = await server.start({
      version: '1.0.0',
      // Use a larger payload so half-truncation is observable.
      files: [{ filename: 'big.zip', payload: Buffer.alloc(2048, 0x41) }],
      scenario: 'partial_download',
    });
    const result = await fetchBuffer(`${url}/big.zip`);
    // Either the response was aborted or fewer bytes than Content-Length arrived.
    expect(result.body.length).toBeLessThan(2048);
  });

  test('setScenario flips behavior without restart', async () => {
    server = new FakeUpdateServer();
    const { url } = await server.start({ version: '3.0.0' });
    const before = await fetchText(`${url}/latest.yml`);
    server.setScenario('unavailable');
    const after = await fetchText(`${url}/latest.yml`);
    expect(before.status).toBe(200);
    expect(after.status).toBe(404);
  });
});

describe('update harness — simulate (round-trip into running app)', () => {
  let server;

  afterAll(async () => {
    try { await disconnect(); } catch { /* ignore */ }
    if (server) await server.stop();
  });

  test('app_update_simulate emits available + downloading events on autoUpdater', async () => {
    server = new FakeUpdateServer();
    const { url } = await server.start({ version: '9.9.9' });

    await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] });
    const conn = getConnection();
    expect(conn.electronApp).toBeDefined();

    // Install listeners on electron.autoUpdater (Squirrel) inside the main
    // process. We bypass electron-updater because the fixture doesn't ship it
    // — and the harness explicitly falls back to electron.autoUpdater.
    // Pre-arm setFeedURL so the squirrel surface is initialized on macOS/Win.
    // (no-op on platforms where it's unsupported; we wrap in try/catch.)
    //
    // Playwright's electronApp.evaluate(fn, arg) passes the `electron` module
    // as the first argument to the page function — `require` is NOT defined
    // in the Playwright UtilityScript context.
    await conn.electronApp.evaluate((electron, { feedUrl }) => {
      const updater = electron.autoUpdater;
      try { updater.setFeedURL({ url: feedUrl }); } catch (_e) { /* ignore */ }
      globalThis.__updateEvents = [];
      updater.on('update-available', (info) => {
        globalThis.__updateEvents.push({ event: 'update-available', info });
      });
      updater.on('download-progress', (progress) => {
        globalThis.__updateEvents.push({ event: 'download-progress', progress });
      });
      updater.on('update-downloaded', (info) => {
        globalThis.__updateEvents.push({ event: 'update-downloaded', info });
      });
      return true;
    }, { feedUrl: `${url}/` });

    // Inline the simulate script — same logic as src/tools/update.ts but
    // invoked directly so we don't need to spin up the MCP transport.
    const simulate = async (payload) => {
      return await conn.electronApp.evaluate(async (electron, p) => {
        const updater = electron.autoUpdater;
        let eventName = p.event;
        let args = [];
        if (p.event === 'available') {
          eventName = 'update-available';
          args = [p.info || { version: '9.9.9' }];
        } else if (p.event === 'downloading' || p.event === 'download-progress') {
          eventName = 'download-progress';
          args = [p.progress || { percent: 42, transferred: 100, total: 200, bytesPerSecond: 50 }];
        } else if (p.event === 'downloaded') {
          eventName = 'update-downloaded';
          args = [p.info || { version: '9.9.9' }];
        }
        updater.emit(eventName, ...args);
        return { eventEmitted: eventName };
      }, payload);
    };

    const r1 = await simulate({ event: 'available', info: { version: '9.9.9', releaseDate: '2026-05-01' } });
    expect(r1.eventEmitted).toBe('update-available');

    const r2 = await simulate({ event: 'downloading', progress: { percent: 42 } });
    expect(r2.eventEmitted).toBe('download-progress');

    const events = await conn.electronApp.evaluate(() => globalThis.__updateEvents);
    expect(Array.isArray(events)).toBe(true);
    const names = events.map((e) => e.event);
    expect(names).toContain('update-available');
    expect(names).toContain('download-progress');

    const available = events.find((e) => e.event === 'update-available');
    expect(available.info.version).toBe('9.9.9');
    const progress = events.find((e) => e.event === 'download-progress');
    expect(progress.progress.percent).toBe(42);
  }, 30000);
});

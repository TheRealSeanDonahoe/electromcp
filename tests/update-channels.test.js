/**
 * T5.3+ — channel-aware routing test.
 *
 * Verifies that the FakeUpdateServer:
 *   1. Honors the configured `channel` option (e.g. 'beta'): the canonical
 *      `/latest.yml` advertises the configured channel's version.
 *   2. Routes to a channel-suffixed manifest (`/latest-beta.yml`) and serves
 *      a per-channel payload distinct from `/latest.yml`.
 *   3. Honors `?channel=<name>` query routing — same effect as path-suffix.
 */
import http from 'http';
import { FakeUpdateServer } from '../build/harness/update-server.js';

function fetchText(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () =>
        resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }),
      );
      res.on('error', reject);
    }).on('error', reject);
  });
}

describe('update server — channel routing', () => {
  let server;

  afterEach(async () => {
    if (server) {
      await server.stop();
      server = null;
    }
  });

  test('configured channel=beta serves the configured version on /latest.yml', async () => {
    server = new FakeUpdateServer();
    const { url } = await server.start({ version: '2.0.0', channel: 'beta' });

    // The canonical manifest reflects the configured channel — for a beta
    // server, /latest.yml advertises version 2.0.0 (the configured one).
    const yml = await fetchText(`${url}/latest.yml`);
    expect(yml.status).toBe(200);
    expect(yml.body).toContain('version: 2.0.0');
  });

  test('path-suffixed /latest-beta.yml routes a channel-aware response distinct from /latest.yml', async () => {
    server = new FakeUpdateServer();
    // Server configured as default 'latest' channel. A request for the beta
    // manifest should yield a channel-suffixed version + filename.
    const { url } = await server.start({ version: '1.0.0' });

    const latest = await fetchText(`${url}/latest.yml`);
    const beta = await fetchText(`${url}/latest-beta.yml`);
    expect(latest.status).toBe(200);
    expect(beta.status).toBe(200);
    expect(latest.body).not.toBe(beta.body);
    // Beta manifest advertises the channel-suffixed version + filename.
    expect(beta.body).toContain('version: 1.0.0-beta');
    expect(beta.body).toMatch(/path: update-1\.0\.0-beta\.zip/);
    expect(latest.body).toContain('version: 1.0.0');
  });

  test('?channel=beta query yields the same beta payload as the path-suffix variant', async () => {
    server = new FakeUpdateServer();
    const { url } = await server.start({ version: '1.0.0' });

    const viaQuery = await fetchText(`${url}/latest.yml?channel=beta`);
    const viaPath = await fetchText(`${url}/latest-beta.yml`);
    expect(viaQuery.status).toBe(200);
    expect(viaPath.status).toBe(200);
    expect(viaQuery.body).toContain('version: 1.0.0-beta');
    expect(viaPath.body).toContain('version: 1.0.0-beta');
    // Both routes should converge on the same advertised filename.
    expect(viaQuery.body).toMatch(/path: update-1\.0\.0-beta\.zip/);
    expect(viaPath.body).toMatch(/path: update-1\.0\.0-beta\.zip/);
  });
});

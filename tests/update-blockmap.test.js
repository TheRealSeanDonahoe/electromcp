/**
 * T5.3+ — blockmap routing test.
 *
 * Verifies the FakeUpdateServer's `<filename>.blockmap` route returns a valid
 * blockmap manifest whose recomputed payload checksums match what we'd get if
 * we hashed each block of the actual served zip ourselves.
 *
 * Coverage (2 cases):
 *   1. /<filename>.blockmap returns a JSON manifest with files[0].checksums
 *      that hashes correctly against the served payload (sha256 per block).
 *   2. The blockmap is referenced by latest.yml (`blockMapSize` field) and
 *      its size matches the bytes we fetched.
 */
import http from 'http';
import crypto from 'crypto';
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

function fetchBuffer(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    }).on('error', reject);
  });
}

describe('update server — blockmap', () => {
  let server;

  afterEach(async () => {
    if (server) {
      await server.stop();
      server = null;
    }
  });

  test('returns a valid sha256 blockmap whose checksums match the served payload', async () => {
    server = new FakeUpdateServer();
    // Use a payload >64KiB so multiple blocks are produced.
    const payload = Buffer.alloc(160 * 1024, 0x42); // 160 KiB
    const { url } = await server.start({
      version: '1.0.0',
      files: [{ filename: 'big-update-1.0.0.zip', payload }],
    });

    const bm = await fetchText(`${url}/big-update-1.0.0.zip.blockmap`);
    expect(bm.status).toBe(200);
    const manifest = JSON.parse(bm.body);
    expect(manifest.version).toBe(2);
    expect(Array.isArray(manifest.files)).toBe(true);
    expect(manifest.files[0].name).toBe('big-update-1.0.0.zip');
    expect(manifest.files[0].size).toBe(payload.length);
    expect(manifest.files[0].blockSize).toBe(64 * 1024);
    expect(manifest.files[0].checksums.length).toBe(3); // 64+64+32 KiB blocks
    expect(manifest.files[0].sizes).toEqual([64 * 1024, 64 * 1024, 32 * 1024]);

    // Verify each block's checksum against the actual served zip.
    const zip = await fetchBuffer(`${url}/big-update-1.0.0.zip`);
    expect(zip.status).toBe(200);
    expect(zip.body.length).toBe(payload.length);

    const blockSize = manifest.files[0].blockSize;
    for (let i = 0; i < manifest.files[0].checksums.length; i++) {
      const off = i * blockSize;
      const chunk = zip.body.subarray(off, off + manifest.files[0].sizes[i]);
      const expected = crypto.createHash('sha256').update(chunk).digest('hex');
      expect(manifest.files[0].checksums[i]).toBe(expected);
    }
  });

  test('latest.yml advertises blockMapSize matching the fetched blockmap byte length', async () => {
    server = new FakeUpdateServer();
    const { url } = await server.start({ version: '7.7.7' });

    const yml = await fetchText(`${url}/latest.yml`);
    expect(yml.status).toBe(200);
    const m = yml.body.match(/blockMapSize:\s*(\d+)/);
    expect(m).toBeTruthy();
    const advertised = Number(m[1]);

    const bm = await fetchBuffer(`${url}/update-7.7.7.zip.blockmap`);
    expect(bm.status).toBe(200);
    expect(bm.body.length).toBe(advertised);

    // Blockmap is parseable JSON and references the right filename.
    const manifest = JSON.parse(bm.body.toString('utf8'));
    expect(manifest.files[0].name).toBe('update-7.7.7.zip');
  });
});

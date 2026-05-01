import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { connect, disconnect, getConnection } from '../build/connection.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures/app/main.js');

beforeAll(async () => {
  await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] });
});

afterAll(async () => {
  try { await disconnect(); } catch { /* ignore */ }
});

test('screenshot returns a valid PNG buffer', async () => {
  const conn = getConnection();
  const buf = await conn.page.screenshot();
  expect(buf).toBeInstanceOf(Buffer);
  expect(buf.length).toBeGreaterThan(100);
  // PNG magic bytes: 89 50 4E 47
  expect(buf[0]).toBe(0x89);
  expect(buf[1]).toBe(0x50);
  expect(buf[2]).toBe(0x4e);
  expect(buf[3]).toBe(0x47);
});

test('page title matches fixture', async () => {
  const conn = getConnection();
  const title = await conn.page.title();
  expect(title).toBe('Test Fixture');
});

test('h1 heading text is readable', async () => {
  const conn = getConnection();
  await conn.page.waitForSelector('#heading');
  const text = await conn.page.locator('#heading').textContent();
  expect(text).toBe('Test App');
});

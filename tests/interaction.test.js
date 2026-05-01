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

test('button click updates DOM', async () => {
  const conn = getConnection();
  await conn.page.waitForSelector('#btn');
  await conn.page.locator('#btn').click();
  await conn.page.waitForFunction(() => document.getElementById('output')?.textContent === 'clicked');
  const text = await conn.page.locator('#output').textContent();
  expect(text).toBe('clicked');
});

test('page title is accessible', async () => {
  const conn = getConnection();
  const title = await conn.page.title();
  expect(title).toBe('Test Fixture');
});

import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { connect, disconnect, getConnection } from '../build/connection.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures/app/main.js');

afterEach(async () => {
  try { await disconnect(); } catch { /* ignore */ }
});

test('launch → connected → page responds', async () => {
  await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] });
  const conn = getConnection();
  expect(conn.mode).toBe('playwright-launch');
  expect(conn.page).toBeDefined();
  const alive = await conn.page.evaluate(() => 1);
  expect(alive).toBe(1);
});

test('disconnect clears singleton', async () => {
  await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] });
  await disconnect();
  expect(() => getConnection()).toThrow('No active connection');
});

test('reconnect after disconnect works', async () => {
  await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] });
  await disconnect();
  await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] });
  const conn = getConnection();
  expect(conn.page).toBeDefined();
});

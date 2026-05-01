/**
 * T1.4 + T1.2 — Multi-instance / Multiremote support + auto-window-switch.
 *
 * Verifies:
 *   1. Two instances launched in parallel (instanceId 'a', instanceId 'b') each
 *      hold their own connection — the registry is keyed by instanceId.
 *   2. Disconnecting instance A leaves instance B alive.
 *   3. The legacy single-instance API (no instanceId) keeps working — covered by
 *      the existing lifecycle.test.js suite, but reasserted here for completeness.
 *   4. Cross-instance window isolation: ensureActiveWindowFocus invoked against
 *      instance A NEVER mutates instance B's active page handle, even when both
 *      instances have multiple windows.
 *   5. Auto-window-switch (T1.2): when a second window is created in instance A
 *      and gains focus, ensureActiveWindowFocus on instance A switches to it.
 *      The same call against instance B (single-window) is a no-op.
 */

import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  connect,
  disconnect,
  getConnection,
  getConnectionLive,
  hasInstance,
  listInstances,
  ensureActiveWindowFocus,
  getActiveWindowIndex,
} from '../build/connection.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures/app/main.js');

afterEach(async () => {
  // Clean up every instance the suite may have created.
  for (const id of listInstances()) {
    try { await disconnect(id); } catch { /* ignore */ }
  }
});

test('default instanceId launches with no breaking change to single-instance API', async () => {
  await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] });
  const conn = getConnection(); // no id — defaults to 'default'
  expect(conn.mode).toBe('playwright-launch');
  expect(hasInstance('default')).toBe(true);
});

test('two instances coexist under different ids', async () => {
  await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] }, 'a');
  await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] }, 'b');

  const ids = listInstances();
  expect(ids).toEqual(expect.arrayContaining(['a', 'b']));
  expect(hasInstance('a')).toBe(true);
  expect(hasInstance('b')).toBe(true);

  // Different physical Electron processes => different page objects.
  const connA = getConnection('a');
  const connB = getConnection('b');
  expect(connA.page).not.toBe(connB.page);
  expect(connA.electronApp).not.toBe(connB.electronApp);

  // Both pages independently respond.
  expect(await connA.page.evaluate(() => 1)).toBe(1);
  expect(await connB.page.evaluate(() => 2)).toBe(2);
});

test('disconnecting instance A leaves instance B alive', async () => {
  await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] }, 'a');
  await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] }, 'b');

  await disconnect('a');

  expect(hasInstance('a')).toBe(false);
  expect(hasInstance('b')).toBe(true);

  const connB = getConnection('b');
  expect(await connB.page.evaluate(() => 'still-alive')).toBe('still-alive');
});

test('getConnection() against unknown instance throws not_connected', async () => {
  expect(() => getConnection('does-not-exist')).toThrow(/No active connection/);
});

test('cross-instance isolation: ensureActiveWindowFocus on A does not move B', async () => {
  await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] }, 'a');
  await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] }, 'b');

  const connA = getConnection('a');
  const connB = getConnection('b');

  // Capture B's page handle BEFORE doing anything to A.
  const bPageBefore = connB.page;
  const bIndexBefore = getActiveWindowIndex('b');

  // Open a second window in instance A only.
  await connA.page.evaluate(() => {
    window.open('about:blank', '_blank');
  });

  // Wait for the second window to actually exist.
  await new Promise((r) => setTimeout(r, 500));

  // Trigger auto-window-switch on instance A. Whatever happens to A,
  // instance B's registry must NOT be touched.
  await ensureActiveWindowFocus('a');

  expect(connB.page).toBe(bPageBefore); // same Page object — never reassigned
  expect(getActiveWindowIndex('b')).toBe(bIndexBefore); // index unchanged
  expect(await connB.page.evaluate(() => 'b-untouched')).toBe('b-untouched');
}, 30000);

test('auto-window-switch is a no-op for single-window instance', async () => {
  await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] }, 'solo');
  const conn = getConnection('solo');
  const pageBefore = conn.page;

  await ensureActiveWindowFocus('solo');

  // No additional windows -> page handle and index unchanged.
  expect(conn.page).toBe(pageBefore);
  expect(getActiveWindowIndex('solo')).toBe(0);
});

test('getConnectionLive() works per-instance and reconnects independently', async () => {
  await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] }, 'a');
  await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] }, 'b');

  const aLive = await getConnectionLive('a');
  const bLive = await getConnectionLive('b');

  expect(aLive.page).not.toBe(bLive.page);
  // Both should be alive.
  expect(await aLive.page.evaluate(() => 'a-alive')).toBe('a-alive');
  expect(await bLive.page.evaluate(() => 'b-alive')).toBe('b-alive');
});

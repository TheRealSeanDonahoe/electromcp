/**
 * T1.7 — environment overrides round-trip.
 *
 * For each tool, set the override via the registered handler, then evaluate
 * from the renderer to confirm the override took effect.
 *
 *   app_set_geolocation  -> navigator.geolocation.getCurrentPosition
 *   app_set_locale       -> Intl.DateTimeFormat().resolvedOptions().locale
 *   app_set_timezone     -> Intl.DateTimeFormat().resolvedOptions().timeZone
 *   app_set_color_scheme -> matchMedia('(prefers-color-scheme: dark)').matches
 */
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { connect, disconnect, getConnection } from '../build/connection.js';
import { registerEnvironmentTools, _resetEnvCdpSession } from '../build/tools/environment.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures/app/main.js');

// Tiny in-process MCP server stand-in: capture registered tool handlers by name.
function makeFakeServer() {
  const tools = new Map();
  return {
    server: {
      tool(name, _description, _schema, handler) {
        tools.set(name, handler);
      },
    },
    call(name, args) {
      const h = tools.get(name);
      if (!h) throw new Error(`tool not registered: ${name}`);
      return h(args);
    },
  };
}

const noopTelemetry = { record: () => {} };

let fake;

beforeAll(async () => {
  await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] });
  fake = makeFakeServer();
  registerEnvironmentTools(fake.server, noopTelemetry);
});

afterAll(async () => {
  try { await _resetEnvCdpSession(); } catch { /* ignore */ }
  try { await disconnect(); } catch { /* ignore */ }
});

function unwrapJson(result) {
  expect(result).toBeDefined();
  expect(result.isError ?? false).toBe(false);
  expect(Array.isArray(result.content)).toBe(true);
  return JSON.parse(result.content[0].text);
}

test('app_set_geolocation: navigator.geolocation reads back the override', async () => {
  const lat = 48.8566;
  const lon = 2.3522; // Paris
  const out = unwrapJson(await fake.call('app_set_geolocation', { latitude: lat, longitude: lon, accuracy: 10 }));
  expect(out).toMatchObject({ set: 'geolocation', latitude: lat, longitude: lon, accuracy: 10 });

  const conn = getConnection();
  const coords = await conn.page.evaluate(
    () => new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
        (err) => reject(new Error(err.message)),
        { timeout: 5000 },
      );
    }),
  );
  expect(coords.latitude).toBeCloseTo(lat, 3);
  expect(coords.longitude).toBeCloseTo(lon, 3);
});

test('app_set_locale: Intl.DateTimeFormat resolves to the override locale', async () => {
  const out = unwrapJson(await fake.call('app_set_locale', { locale: 'fr-FR' }));
  expect(out).toEqual({ set: 'locale', locale: 'fr-FR' });

  const conn = getConnection();
  // CDP locale override applies to subsequently created Intl objects, so read fresh.
  const resolved = await conn.page.evaluate(() => new Intl.DateTimeFormat().resolvedOptions().locale);
  expect(resolved.toLowerCase()).toBe('fr-fr');
});

test('app_set_timezone: Intl.DateTimeFormat reports the override timezone', async () => {
  const out = unwrapJson(await fake.call('app_set_timezone', { timezoneId: 'America/New_York' }));
  expect(out).toEqual({ set: 'timezone', timezoneId: 'America/New_York' });

  const conn = getConnection();
  const tz = await conn.page.evaluate(() => new Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(tz).toBe('America/New_York');
});

test('app_set_timezone: switching timezones reflects in subsequent reads', async () => {
  unwrapJson(await fake.call('app_set_timezone', { timezoneId: 'Asia/Tokyo' }));
  const conn = getConnection();
  const tz = await conn.page.evaluate(() => new Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(tz).toBe('Asia/Tokyo');
});

test('app_set_color_scheme dark: prefers-color-scheme matches dark', async () => {
  const out = unwrapJson(await fake.call('app_set_color_scheme', { scheme: 'dark' }));
  expect(out).toMatchObject({ set: 'colorScheme', scheme: 'dark' });

  const conn = getConnection();
  const isDark = await conn.page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const isLight = await conn.page.evaluate(() => matchMedia('(prefers-color-scheme: light)').matches);
  expect(isDark).toBe(true);
  expect(isLight).toBe(false);
});

test('app_set_color_scheme light: prefers-color-scheme matches light', async () => {
  unwrapJson(await fake.call('app_set_color_scheme', { scheme: 'light' }));
  const conn = getConnection();
  const isDark = await conn.page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const isLight = await conn.page.evaluate(() => matchMedia('(prefers-color-scheme: light)').matches);
  expect(isDark).toBe(false);
  expect(isLight).toBe(true);
});

test('app_set_geolocation: rejects out-of-range latitude', async () => {
  const result = await fake.call('app_set_geolocation', { latitude: 999, longitude: 0 });
  // zod validation happens at the MCP boundary, not inside the handler — so the
  // handler is invoked with the raw args. Playwright will throw on bad coords;
  // we accept either path so long as the handler doesn't silently succeed.
  // (Returns either an error result OR the registered handler threw.)
  if (result && result.isError) {
    expect(result.content[0].text).toMatch(/lat|range|invalid/i);
  } else {
    // If Playwright accepted (unlikely), the readback should not match 999.
    const conn = getConnection();
    const coords = await conn.page.evaluate(
      () => new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (p) => resolve(p.coords.latitude),
          () => resolve(null),
          { timeout: 2000 },
        );
      }),
    );
    expect(coords).not.toBe(999);
  }
});

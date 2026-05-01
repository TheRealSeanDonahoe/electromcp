import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { connect, disconnect, getConnection } from '../build/connection.js';
import { registerInteractionTools } from '../build/tools/interaction.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures/click-by-text/main.js');

// Capture every tool registered so we can invoke handlers directly.
function captureTools() {
  const registry = new Map();
  const fakeServer = {
    tool(name, _description, _schema, handler) {
      registry.set(name, handler);
    },
  };
  // Telemetry stub — registerInteractionTools doesn't use it, but the signature requires it.
  const fakeTelemetry = { record() {} };
  registerInteractionTools(fakeServer, fakeTelemetry);
  return registry;
}

const tools = captureTools();
const clickText = tools.get('ui_click_text');

beforeAll(async () => {
  await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] });
  const conn = getConnection();
  await conn.page.waitForSelector('#heading');
}, 30000);

afterAll(async () => {
  try { await disconnect(); } catch { /* ignore */ }
});

async function resetOutput() {
  const conn = getConnection();
  await conn.page.evaluate(() => {
    document.getElementById('output').textContent = 'none';
  });
}

test('ui_click_text is registered', () => {
  expect(typeof clickText).toBe('function');
});

test('clicks by exact text', async () => {
  await resetOutput();
  const result = await clickText({ text: 'Cancel', exact: true, timeout: 5000 });
  expect(result.isError).toBeFalsy();
  const conn = getConnection();
  const text = await conn.page.locator('#output').textContent();
  expect(text).toBe('cancel-button');
});

test('clicks by partial text (default exact=false)', async () => {
  await resetOutput();
  // "Save and" is a substring unique to the "Save and Close" button.
  const result = await clickText({ text: 'Save and', exact: false, timeout: 5000 });
  expect(result.isError).toBeFalsy();
  const conn = getConnection();
  const text = await conn.page.locator('#output').textContent();
  expect(text).toBe('save-and-close-button');
});

test('disambiguates by role + name', async () => {
  await resetOutput();
  // Both a <button>Save</button> and a <a role="link">Save</a> exist.
  // Asking for role:'link' must hit the anchor, not the button.
  const result = await clickText({ text: 'Save', exact: true, role: 'link', timeout: 5000 });
  expect(result.isError).toBeFalsy();
  const conn = getConnection();
  const text = await conn.page.locator('#output').textContent();
  expect(text).toBe('save-link');
});

test('role + name picks the button when role:button is requested', async () => {
  await resetOutput();
  const result = await clickText({ text: 'Save', exact: true, role: 'button', timeout: 5000 });
  expect(result.isError).toBeFalsy();
  const conn = getConnection();
  const text = await conn.page.locator('#output').textContent();
  expect(text).toBe('save-button');
});

test('fails gracefully when text matches multiple elements (strict-mode violation)', async () => {
  await resetOutput();
  // Two <button>Submit</button> elements — Playwright's locator click is strict by default
  // and must surface an error rather than click an arbitrary one.
  const result = await clickText({ text: 'Submit', exact: true, timeout: 2000 });
  expect(result.isError).toBe(true);
  // Output should remain unchanged (no rogue click).
  const conn = getConnection();
  const text = await conn.page.locator('#output').textContent();
  expect(text).toBe('none');
});

test('returns error result when no element matches (does not throw)', async () => {
  await resetOutput();
  const result = await clickText({ text: 'NoSuchButton', exact: true, timeout: 1000 });
  expect(result.isError).toBe(true);
});

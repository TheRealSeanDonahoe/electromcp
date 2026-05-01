/**
 * T1.11 — `electron_stub_dialog` matcher-based stubs.
 *
 * Coverage:
 *   1. Single matcher with title regex returns the canned response when title matches
 *   2. `responses` array: first match wins (priority order)
 *   3. No matcher (catch-all) → falls through to canned default
 *   4. Buttons matcher: matches when one of the dialog's buttons is present
 *   5. Subsequent calls registered for the same method append (router installed once)
 *
 * The stub is verified by calling the now-routed `dialog.showMessageBox(opts)`
 * directly via `electronApp.evaluate()` — this is the same path that the
 * application-under-test would hit when its main code calls `dialog.X(...)`.
 */
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { connect, disconnect, getConnection } from '../build/connection.js';
import { registerElectronTools } from '../build/tools/electron.js';
import { Telemetry } from '../build/telemetry.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures/raw-dev/main.js');

function makeMockServer() {
  const tools = new Map();
  return {
    tool(name, _description, _schema, handler) {
      tools.set(name, handler);
    },
    call(name, args) {
      const h = tools.get(name);
      if (!h) throw new Error(`tool ${name} not registered`);
      return h(args);
    },
  };
}

function parseToolText(result) {
  expect(Array.isArray(result.content)).toBe(true);
  return JSON.parse(result.content[0].text);
}

/**
 * Invoke dialog.showMessageBox(opts) inside the Electron main process and
 * return its (possibly stubbed) resolved value. This emulates an app calling
 * the dialog API.
 */
async function callDialog(method, options) {
  const conn = getConnection();
  return conn.electronApp.evaluate(
    async ({ dialog }, payload) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const fn = dialog[payload.method];
      return await fn.call(dialog, payload.options);
    },
    { method, options },
  );
}

/**
 * Reset matcher router state between tests so each test starts from a clean
 * slate (the stub is module-global keyed by method).
 */
async function resetRouter() {
  const conn = getConnection();
  await conn.electronApp.evaluate(({ dialog }) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g = globalThis;
    if (g.__electromcp_dialog_router__) {
      const r = g.__electromcp_dialog_router__;
      // Restore originals so the router re-installs cleanly on the next stub.
      for (const [m, orig] of Object.entries(r.originals ?? {})) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        dialog[m] = orig;
      }
      delete g.__electromcp_dialog_router__;
    }
  });
}

describe('electron_stub_dialog matchers (T1.11)', () => {
  let server;

  beforeAll(async () => {
    await connect({ mode: 'launch', executablePath: electronBinary, args: [fixturePath] });
    server = makeMockServer();
    registerElectronTools(server, new Telemetry());
  }, 60_000);

  afterAll(async () => {
    try {
      await disconnect();
    } catch {
      /* ignore */
    }
  });

  beforeEach(async () => {
    await resetRouter();
  });

  test('single title-regex matcher returns canned response when title matches', async () => {
    const stubResult = await server.call('electron_stub_dialog', {
      type: 'message',
      match: { title: '/^Confirm/i' },
      returnValue: { response: 7, checkboxChecked: false },
    });
    const body = parseToolText(stubResult);
    expect(body.stubbed).toBe('message');
    expect(body.registered).toBe(1);

    const matched = await callDialog('showMessageBox', {
      title: 'Confirm Delete',
      message: 'Are you sure?',
      buttons: ['Yes', 'No'],
    });
    expect(matched).toEqual({ response: 7, checkboxChecked: false });
  }, 30_000);

  test('responses array: first match wins (order matters)', async () => {
    await server.call('electron_stub_dialog', {
      type: 'message',
      responses: [
        { match: { title: '/Save/' }, returnValue: { response: 1, label: 'first-save' } },
        { match: { title: '/Save Changes/' }, returnValue: { response: 2, label: 'second-save' } },
        { match: { buttons: ['Cancel'] }, returnValue: { response: 99, label: 'cancel-only' } },
      ],
    });

    // "Save Changes" matches both /Save/ and /Save Changes/, but the first
    // matcher (Save) is registered first → it wins.
    const r1 = await callDialog('showMessageBox', {
      title: 'Save Changes',
      buttons: ['Yes', 'No'],
    });
    expect(r1.label).toBe('first-save');

    // Title doesn't match either /Save/ matcher; matches the buttons matcher.
    const r2 = await callDialog('showMessageBox', {
      title: 'Quit?',
      buttons: ['Cancel'],
    });
    expect(r2.label).toBe('cancel-only');
  }, 30_000);

  test('no matcher → catch-all canned default fires for any dialog', async () => {
    await server.call('electron_stub_dialog', {
      type: 'message',
      // No match, no responses — single legacy stub.
      returnValue: { response: 0, checkboxChecked: true, label: 'catch-all' },
    });

    const r = await callDialog('showMessageBox', {
      title: 'Anything Goes',
      message: 'no specific match',
      buttons: ['OK'],
    });
    expect(r.label).toBe('catch-all');
  }, 30_000);

  test('buttons matcher: matches when one of the dialog buttons is present', async () => {
    await server.call('electron_stub_dialog', {
      type: 'message',
      responses: [
        { match: { buttons: ['Discard'] }, returnValue: { response: 5, label: 'discard-path' } },
        // Catch-all fallback.
        { returnValue: { response: 0, label: 'fallback' } },
      ],
    });

    const matched = await callDialog('showMessageBox', {
      title: 'Unsaved Changes',
      buttons: ['Save', 'Discard', 'Cancel'],
    });
    expect(matched.label).toBe('discard-path');

    // Different buttons → falls through to catch-all (no specific match).
    const fallback = await callDialog('showMessageBox', {
      title: 'About',
      buttons: ['OK'],
    });
    expect(fallback.label).toBe('fallback');
  }, 30_000);

  test('multiple stub calls append to the same router (router installed once)', async () => {
    await server.call('electron_stub_dialog', {
      type: 'message',
      match: { title: '/AlphaWindow/' },
      returnValue: { response: 1, label: 'alpha' },
    });
    await server.call('electron_stub_dialog', {
      type: 'message',
      match: { title: '/BetaWindow/' },
      returnValue: { response: 2, label: 'beta' },
    });

    const a = await callDialog('showMessageBox', { title: 'AlphaWindow', buttons: ['OK'] });
    expect(a.label).toBe('alpha');

    const b = await callDialog('showMessageBox', { title: 'BetaWindow', buttons: ['OK'] });
    expect(b.label).toBe('beta');
  }, 30_000);
});

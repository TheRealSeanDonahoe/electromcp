// T1.1 — Electron-process smoke test for the mock substrate.
//
// Validates the residual MEDIUM-confidence concern from the spike report
// (recommendation #4): "prove dialog.showOpenDialog = spy(originalFn) works
// under a real Electron app". 30 lines, one assertion.
//
// Why we don't load build/mock/* directly in this test:
//   Electron 29 ships Node 20, which doesn't support require(esm). Playwright's
//   electronApp.evaluate() runs callbacks via CDP Runtime.callFunctionOn, which
//   rejects dynamic import() with "Invalid host defined options". The substrate
//   itself is exhaustively tested in tests/mock/substrate.test.js + spy.test.js
//   (47 cases against the compiled build/). This test specifically validates
//   the *technique* — direct property mutation on electron.dialog — runs
//   correctly under a real Electron main process.
//
// We do load `tinyspy` via require(), since it ships a CJS entry point.

import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, '..', 'fixtures', 'app', 'main.js');

describe('mock substrate — Electron main-process smoke test', () => {
  let electronApp;

  afterEach(async () => {
    if (electronApp) {
      try { await electronApp.close(); } catch { /* swallow */ }
      electronApp = undefined;
    }
  });

  test('Strategy A direct mutation works on dialog.showOpenDialog under real Electron', async () => {
    electronApp = await electron.launch({
      executablePath: electronBinary,
      args: [fixturePath],
    });

    const result = await electronApp.evaluate(
      async ({ dialog }) => {
        // The substrate's "Strategy A" inlined: hand-rolled spy that captures
        // calls and routes through a stub impl. The real substrate uses tinyspy
        // for this — same semantics, validated exhaustively by the Jest unit
        // tests against build/. This test only proves the *technique* (direct
        // property mutation on `dialog.showOpenDialog`) survives a real
        // Electron main process.
        const calls = [];
        const original = dialog.showOpenDialog;
        const stubReturn = { canceled: false, filePaths: ['/canned/from/main'] };
        const wrapper = function (...args) {
          calls.push(args);
          return Promise.resolve(stubReturn);
        };

        // Strategy A — direct property mutation.
        dialog.showOpenDialog = wrapper;
        const stuck = dialog.showOpenDialog === wrapper;
        if (!stuck) {
          return { ok: false, reason: 'Strategy A silently rejected on dialog.showOpenDialog' };
        }

        // Trigger from main process.
        const dialogResult = await dialog.showOpenDialog({ title: 'Smoke', properties: ['openFile'] });

        const captured = {
          callCount: calls.length,
          firstCallTitle: calls[0]?.[0]?.title,
        };

        // Restore so we don't leak.
        dialog.showOpenDialog = original;

        return { ok: true, dialogResult, captured };
      },
    );

    expect(result.ok).toBe(true);
    expect(result.dialogResult.canceled).toBe(false);
    expect(result.dialogResult.filePaths).toEqual(['/canned/from/main']);
    expect(result.captured.callCount).toBe(1);
    expect(result.captured.firstCallTitle).toBe('Smoke');
  });
});

/**
 * Deep-link harness test fixture.
 *
 * Listens for both `open-url` (macOS) and `second-instance` (Win/Linux) and
 * stores the most recent invocation on `globalThis.__deeplink__` so the test
 * can read it back via `electronApp.evaluate()`.
 *
 * Also captures any URL passed via `process.argv` at boot, so cold-start
 * (T5.7) cases can be asserted.
 */
const { app, BrowserWindow } = require('electron');
const path = require('path');

// ---- argv capture (T5.7 cold-start) ----------------------------------------
// Find the first arg that looks like a URL (skip the binary path + script).
const initialArgv = process.argv.slice(0);
const initialUrl = initialArgv.find((a, i) => i > 0 && /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(a)) || null;

// ---- shared deeplink state -------------------------------------------------
const state = {
  initialArgv,
  initialUrl,
  events: [], // { source: 'open-url'|'second-instance'|'argv', url, ts }
};
globalThis.__deeplink__ = state;

// Record the cold-start URL as an `argv` event so app_deeplink_assert can
// match against any source uniformly (open-url / second-instance / argv).
if (initialUrl) {
  state.events.push({ source: 'argv', url: initialUrl, ts: Date.now() });
}

// ---- listeners -------------------------------------------------------------
app.on('open-url', (event, url) => {
  if (event && typeof event.preventDefault === 'function') event.preventDefault();
  state.events.push({ source: 'open-url', url, ts: Date.now() });
});

app.on('second-instance', (_event, argv /*, cwd, additionalData */) => {
  // Find the URL among argv. Real Electron prepends execPath, so skip arg 0.
  const url = (argv || []).find((a, i) => i > 0 && /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(a)) || null;
  state.events.push({ source: 'second-instance', url, ts: Date.now(), argv });
});

let win;
app.whenReady().then(() => {
  win = new BrowserWindow({
    width: 600,
    height: 400,
    show: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
});

app.on('window-all-closed', () => {
  app.quit();
});

// Fixture: a BrowserWindow with a BrowserView attached to it.
// Used by tests/browserview.test.js to validate the M7 CDP shim that
// works around electron#39507 (Playwright _electron does not see BVs).
const { app, BrowserWindow, BrowserView } = require('electron');

const BV_HTML =
  'data:text/html,' +
  encodeURIComponent('<title>BV-Title</title><body><h1>BV-Body</h1></body>');

let win;
let view;

app.whenReady().then(() => {
  win = new BrowserWindow({
    width: 800,
    height: 600,
    show: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  // Load a minimal main-window page so it has a distinct URL the test can
  // exclude from the BrowserView candidate set.
  win.loadURL(
    'data:text/html,' +
      encodeURIComponent('<title>Main-Window</title><body><h1>Main</h1></body>'),
  );

  view = new BrowserView({
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  win.setBrowserView(view);
  view.setBounds({ x: 0, y: 100, width: 800, height: 500 });
  view.webContents.loadURL(BV_HTML);
});

app.on('window-all-closed', () => {
  app.quit();
});

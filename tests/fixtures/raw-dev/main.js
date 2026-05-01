const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');

let win;

// IPC handlers used by tests/ipc-invoke.test.js (T1.10).
// Additive: echoes the first argument; sums numeric arguments.
ipcMain.handle('echo', async (_event, value) => value);
ipcMain.handle('sum', async (_event, ...nums) => nums.reduce((a, b) => a + b, 0));
ipcMain.handle('throws', async () => {
  throw new Error('handler boom');
});

app.whenReady().then(() => {
  win = new BrowserWindow({
    width: 800,
    height: 600,
    show: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
});

app.on('window-all-closed', () => {
  app.quit();
});

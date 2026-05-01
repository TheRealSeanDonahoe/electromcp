// Preload for raw-dev fixture.
// Exposes a minimal ipcRenderer surface to the renderer for the
// tests/ipc-invoke.test.js renderer-side coverage. Matches the convention
// expected by src/tools/ipc-invoke.ts (window.electron.ipcRenderer).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electron', {
  ipcRenderer: {
    invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
    send: (channel, ...args) => ipcRenderer.send(channel, ...args),
  },
});

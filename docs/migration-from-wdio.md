# Migrating from WebdriverIO Electron service to ElectroMCP

`@wdio/electron-service` is the dominant Electron testing tool — about 12.5K weekly downloads, MIT, well-maintained. ElectroMCP is not trying to replace it for human-driven test suites. It exists for AI-driven workflows: same mock substrate (`tinyspy` + `@vitest/spy`), same vitest-spy ergonomics, exposed as MCP tools any agent can drive.

The mock surfaces map almost 1:1. Below is every WDIO mock surface and its ElectroMCP equivalent.

## Substrate

WDIO uses Babel/recast to rewrite live main-process module functions into `tinyspy` wrappers, then exposes the Vitest mock surface across the renderer<->main boundary. ElectroMCP uses the same approach (`src/mock/spy.ts`, `src/mock/rewriter.ts`, `src/mock/registry.ts`). If your WDIO mocks worked, your ElectroMCP mocks will work — and the assertions surface (`.calls`, `.lastCall`, `.results`, `mockReturnValue`, `mockReturnValueOnce`, `mockClear`, `mockReset`, `mockRestore`) is identical.

## Pattern 1 — Launching

WDIO:
```ts
// wdio.conf.ts
export const config = {
  services: [['electron', { appBinaryPath: '/path/to/MyApp.app/Contents/MacOS/MyApp' }]],
  // or appEntryPoint, or autodetect via Forge / electron-builder
};
```

ElectroMCP:
```
app_launch  { stubMode: 'auto' }
```

Or, if you need the equivalent of WDIO's explicit overrides:
```
app_launch  {
  appBinaryPath: '/path/to/MyApp.app/Contents/MacOS/MyApp',
  // or appEntryPoint: 'src/main.ts'
  stubMode: 'auto'
}
```

ElectroMCP detects 6 archetypes (raw dev, Forge, Forge 6, electron-builder, electron-vite, Quasar). WDIO covers Forge and electron-builder. Both fall back through `node_modules/.bin/electron` + `package.json#main`.

## Pattern 2 — Asserting on a dialog

WDIO:
```ts
const dialog = await browser.electron.mock('dialog', 'showOpenDialog');
dialog.mockReturnValueOnce({ canceled: false, filePaths: ['/tmp/x.txt'] });

await openFile();

expect(dialog).toHaveBeenCalledTimes(1);
expect(dialog.mock.calls[0][1].title).toBe('Open file');
```

ElectroMCP:
```
electron_stub_dialog  {
  type: 'showOpenDialog',
  match: { title: 'Open file' },
  response: { canceled: false, filePaths: ['/tmp/x.txt'] }
}

ui_click  { text: 'Open…' }

# Read the captured calls back via main_state or via the dialog stub registry:
electron_main_state
```

Or, if you don't need a custom return and just want every dialog auto-stubbed so your test doesn't hang:
```
app_launch  { stubMode: 'auto' }
```

`stubMode: 'auto'` wires sane defaults for dialog + menu + tray + notification + shell.openExternal at boot. WDIO requires per-call manual stubbing for each. This is the single biggest ergonomic gain.

## Pattern 3 — Asserting on IPC

WDIO:
```ts
const handler = await browser.electron.mock('ipcMain', 'handle');
// ... drive the renderer ...
expect(handler).toHaveBeenCalledWith('save', expect.objectContaining({ id: 42 }));
```

ElectroMCP gives you both mock and observe:

Mock (override an `ipcMain.handle` return):
```
electron_ipc_mock  {
  channel: 'save',
  response: { ok: true, id: 42 }
}
```

Observe (no mock — just record live traffic):
```
electron_ipc_listen   { channels: ['save', 'load'] }
ui_click              { text: 'Save' }
electron_ipc_assert   { channel: 'save', calledWith: { id: 42 }, calledTimes: 1 }
electron_ipc_traffic  { channel: 'save' }   # full event log with timestamps
```

Replay a traffic capture from prod:
```
electron_ipc_replay  { traceFile: './traces/bug-1234.json' }
```

WDIO has no equivalent of `electron_ipc_listen` / `electron_ipc_traffic` / `electron_ipc_replay` — it only mocks. ElectroMCP records live traffic and lets you replay it.

## Pattern 4 — Asserting on `shell.openExternal`

WDIO:
```ts
const openExternal = await browser.electron.mock('shell', 'openExternal');
openExternal.mockResolvedValue(undefined);
await clickHelp();
expect(openExternal).toHaveBeenCalledWith('https://docs.example.com/help');
```

ElectroMCP:
```
electron_stub_shell_open_external  { mode: 'capture' }
ui_click                            { text: 'Help' }
electron_main_state                 # shell.openExternal capture is in the registry
```

Or if you launched with `stubMode: 'auto'`, it's already armed:
```
app_launch                          { stubMode: 'auto' }
ui_click                            { text: 'Help' }
electron_main_state                 # check the openExternal registry
```

## Surface mapping reference

| WDIO mock surface | ElectroMCP MCP tool |
|---|---|
| `browser.electron.mock('dialog', 'showOpenDialog')` | `electron_stub_dialog { type: 'showOpenDialog', match, response }` |
| `browser.electron.mock('dialog', 'showSaveDialog')` | `electron_stub_dialog { type: 'showSaveDialog', match, response }` |
| `browser.electron.mock('dialog', 'showMessageBox')` | `electron_stub_dialog { type: 'showMessageBox', match, response }` |
| `browser.electron.mock('app', 'getPath')` | `electron_app_get_path { name }` (real read) or stub via main_state-aware mock |
| `browser.electron.mock('app', 'getAppMetrics')` | `electron_app_get_metrics` |
| `browser.electron.mock('BrowserWindow', '...')` | `electron_main_state` (read) + `electron_stub_*` for write paths |
| `browser.electron.mock('Menu', 'setApplicationMenu')` | `electron_stub_menu` (auto on `stubMode: 'auto'`) |
| `browser.electron.mock('Menu', 'buildFromTemplate')` | `electron_stub_menu` (covers both call sites) |
| `menu_click("File > Save")` | `menu_click { path: 'File > Save' }` (no WDIO equivalent — WDIO requires you to manually invoke the captured callback) |
| `browser.electron.mock('Tray', '*')` | `electron_stub_tray`, then `tray_click { trayId, type }` |
| `browser.electron.mock('Notification', '*')` | `electron_stub_notification`, then `notification_assert` |
| `browser.electron.mock('shell', 'openExternal')` | `electron_stub_shell_open_external { mode }` (or `electron_shell_open_external { stub }` for explicit invocation) |
| `browser.electron.mock('clipboard', 'readText')` | `electron_clipboard_read` (real) or stub via mock substrate |
| `browser.electron.mock('clipboard', 'writeText')` | `electron_clipboard_write` (real) or stub |
| `browser.electron.mock('ipcMain', 'handle')` | `electron_ipc_mock { channel, response }` |
| `browser.electron.execute(fn)` | `app_evaluate_main` (requires `ALLOW_MAIN_EVAL=1`) |
| `browser.electron.api.call(fn)` (renderer) | `app_evaluate_renderer { script }` |
| Custom IPC mock via `ipcMain.handle` | `electron_ipc_mock { channel, response }` or `electron_ipc_invoke_main { channel, args }` |
| Per-window switch | `window_switch { title }` (or automatic via `auto-window-switch` middleware) |
| Multi-instance via Multiremote | `app_launch { instanceId: 'a' }` + per-call `instanceId` parameter |

## What you gain by switching

- **One toggle for native shell stubs** — `stubMode: 'auto'`. WDIO has no equivalent.
- **Live IPC observability** — `electron_ipc_listen` / `_traffic` / `_replay`. WDIO mocks but doesn't observe.
- **Marquee `electron_main_state`** — full nervous-system snapshot in a single call.
- **Auto-update simulation** — `app_update_server_start`, `app_update_simulate`, `app_update_assert_called`, `app_squirrel_simulate`.
- **Deep-link harness** — `app_deeplink_register` / `_fire` / `_simulate_cold_start` / `_assert`.
- **Perf gating** — `app_perf_assert`.
- **Visual regression** — `ui_screenshot_match` with auto-mask + per-OS baselines (and optional `app_screenshot_match_docker` for cross-OS-stable diffs).
- **Recipe packages** — drive your real installed Slack / Discord / Notion / Linear via MCP with auth_scope + PII redaction + audit log + readonly default.
- **Codegen** — record an MCP session, export as a runnable Playwright `.spec.ts`.

## What you keep

- Your mocks. Same substrate, same ergonomics, same `.calls` / `.lastCall` / `mockReturnValue` surface.
- Your archetype detection. Forge and builder still autodetect; you also get electron-vite, Quasar, and `package.json#main` fallback.
- Your test runner. ElectroMCP's `test_run` shells out to whatever you already use (Jest, Vitest, Playwright, Mocha).

## Caveats

- ElectroMCP's `electron_ipc_send` is renderer-side only; if your app sets `contextIsolation: true` without a contextBridge-exposed `ipcRenderer` and without `nodeIntegration: true`, prefer `electron_ipc_invoke_renderer` or evaluate via `app_evaluate_renderer`.
- HAR / video recording require launch mode (cannot be added to a CDP-attached session).
- `app_evaluate_main` is launch mode only and requires `ALLOW_MAIN_EVAL=1`.

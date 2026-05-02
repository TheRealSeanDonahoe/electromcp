# Migrating from Spectron to ElectroMCP

Spectron was archived on 2022-02-01 (final version 19.0.0). It still works for old Electron versions, but it's frozen against modern Electron and most maintainers have moved on. ElectroMCP is the recommended migration path: same direct module-proxy ergonomics that made Spectron great (`app.electron.clipboard.readText()`-style one-call access), exposed as MCP tools that any AI agent can drive.

## Lifecycle

Spectron:
```ts
import { Application } from 'spectron';

const app = new Application({
  path: '/path/to/MyApp.app/Contents/MacOS/MyApp',
  args: ['./'],
});
await app.start();

// later
await app.stop();
```

ElectroMCP:
```
app_launch  {
  appBinaryPath: '/path/to/MyApp.app/Contents/MacOS/MyApp'
  // or omit entirely — ElectroMCP autodetects from
  // raw dev / Forge / Forge 6 / electron-builder / electron-vite / Quasar.
}

# later
app_stop
```

`app_health` is the equivalent of polling `app.isRunning()`. It auto-reconnects if the page died.

## `app.client` (WebDriver under the hood)

Spectron's `app.client` is a WebdriverIO browser session against the renderer. ElectroMCP's UI tools cover the same surface:

| Spectron | ElectroMCP |
|---|---|
| `app.client.$('selector')` | `ui_get_element { selector }` |
| `app.client.$$('selector')` | (use `ui_get_dom` and parse, or chain `ui_get_element` calls) |
| `app.client.click('selector')` | `ui_click { selector }` (or `ui_click_text { text }` for the semantic version) |
| `app.client.setValue('selector', value)` | `ui_fill { selector, value }` |
| `app.client.keys('Enter')` | `ui_press { key: 'Enter' }` |
| `app.client.getText('selector')` | `ui_get_element { selector }` (`textContent` field) |
| `app.client.waitUntilTextExists('selector', 'foo')` | `ui_wait_for { selector, text: 'foo' }` |
| `app.client.execute(fn)` | `app_evaluate_renderer { script }` |
| `app.client.getRenderProcessLogs()` | `app_console_logs` |
| `app.client.getMainProcessLogs()` | `app_console_logs` (renderer side) + `app_evaluate_main` (requires `ALLOW_MAIN_EVAL=1`) |

## `app.electron.*` (the Spectron killer feature)

The thing Spectron really did that no replacement matched cleanly: direct main-process module proxying. `app.electron.clipboard.readText()` would round-trip into main and read the clipboard. That's exactly what ElectroMCP's sugar layer covers:

| Spectron | ElectroMCP |
|---|---|
| `app.electron.clipboard.readText()` | `electron_clipboard_read` |
| `app.electron.clipboard.writeText(s)` | `electron_clipboard_write { text: s }` |
| `app.electron.shell.openExternal(url)` | `electron_shell_open_external { url, stub: 'real' }` (or `'capture'` for tests) |
| `app.electron.app.getPath('userData')` | `electron_app_get_path { name: 'userData' }` |
| `app.electron.app.getAppMetrics()` | `electron_app_get_metrics` |
| `app.electron.app.isReady()` | `electron_main_state` (`isReady` field) |
| `app.electron.app.getLocale()` | `electron_main_state` (`locale` field) |
| `app.electron.ipcRenderer.send('save', payload)` | `electron_ipc_send { channel: 'save', payload }` |
| `app.electron.ipcRenderer.invoke('save', payload)` | `electron_ipc_invoke_renderer { channel: 'save', args: [payload] }` |
| `app.electron.ipcRenderer.on('event', fn)` | `electron_ipc_listen { channels: ['event'] }` then `electron_ipc_traffic { channel: 'event' }` |

## `app.browserWindow.*`

Spectron exposed the focused BrowserWindow over a remote-style proxy.

| Spectron | ElectroMCP |
|---|---|
| `app.browserWindow.isVisible()` | `electron_main_state` (visit window's `visible` field) |
| `app.browserWindow.isFocused()` | `electron_main_state` (visit window's `focused` field) |
| `app.browserWindow.getTitle()` | `window_list` or `electron_main_state` |
| `app.browserWindow.getBounds()` | `electron_main_state` (window's `bounds` field) |
| `app.browserWindow.minimize()` / `maximize()` / `restore()` | `app_evaluate_main { script: "BrowserWindow.getFocusedWindow().minimize()" }` (gated by `ALLOW_MAIN_EVAL=1`) |
| `app.browserWindow.capturePage()` | `ui_screenshot` |
| `app.browserWindow.loadURL(url)` | `app_evaluate_main` |

For multi-window apps, use `window_list`, then `window_switch { title }`. ElectroMCP also auto-switches to the active BrowserWindow before each tool call (mirrors WDIO's `ensureActiveWindowFocus`).

## `app.mainProcess.*`

| Spectron | ElectroMCP |
|---|---|
| `app.mainProcess.argv()` | `app_evaluate_main { script: 'process.argv' }` |
| `app.mainProcess.env()` | `app_evaluate_main { script: 'process.env' }` |
| `app.mainProcess.platform()` | `app_evaluate_main { script: 'process.platform' }` |
| `app.mainProcess.crash()` | `app_evaluate_main { script: 'process.crash()' }` then `electron_on_crash` to wait |

## `app.webContents.*`

| Spectron | ElectroMCP |
|---|---|
| `app.webContents.getURL()` | `window_list` (each window has `url`) |
| `app.webContents.executeJavaScript(s)` | `app_evaluate_renderer { script: s }` |
| `app.webContents.openDevTools()` | `app_evaluate_main { script: 'BrowserWindow.getFocusedWindow().webContents.openDevTools()' }` |
| `app.webContents.send('channel', payload)` | `electron_ipc_invoke_renderer` (or `app_evaluate_main`) |

## What you gain over Spectron

Spectron froze in 2022. ElectroMCP ships everything Spectron never did:

- **Auto-update simulation** — fake update server + scenarios + Squirrel.Windows simulation.
- **Deep-link harness** — register, fire (warm), simulate cold start, assert.
- **Native shell auto-stub** — `app_launch { stubMode: 'auto' }` covers dialog + menu + tray + notification + shell.openExternal.
- **IPC observability** — listen, traffic log, replay (Spectron #91 was open for years; finally answered).
- **Perf gating** — `app_perf_assert { metric: 'startup', under: 1500 }`.
- **Visual regression** — per-OS baselines + auto-mask + optional Docker-normalized mode.
- **Multi-session introspection** — `app_partitions`, `partition_snapshot`, `partition_assert_isolated`.
- **BrowserView shim** — Playwright doesn't support BrowserView; ElectroMCP exposes `browserview_list` / `_evaluate` / `_screenshot` via raw CDP.
- **Process-name attach** — `app_attach_by_name { name: 'Slack' }` finds running Electron processes via `ps`.
- **Recipe packages** — drive Slack / Discord / Notion / Linear via secured MCP tools.

## What you'll need to change

- Spectron's tests are typically Mocha. ElectroMCP doesn't ship a test runner — `test_run` shells out to whatever you have. Keep using Mocha; just swap the `app.*` calls for ElectroMCP MCP tools.
- Spectron used WebDriver under the hood; ElectroMCP uses Playwright `_electron` and CDP. Your selectors stay the same (CSS / XPath both work via `ui_click`), but you can also use `ui_click_text` for a semantic locator that survives CSS refactors.
- Spectron worked against Electron 1–13. ElectroMCP requires modern Electron (we test against 29+).

## Pattern: a Spectron test, ported

Before:
```ts
const app = new Application({ path });
await app.start();
await app.client.waitUntilWindowLoaded();
const count = await app.client.getWindowCount();
expect(count).toBe(1);
const title = await app.browserWindow.getTitle();
expect(title).toBe('My App');
await app.electron.ipcRenderer.send('save', { id: 42 });
await app.stop();
```

After (MCP tool calls):
```
app_launch                # zero-config; uses package.json#main fallback
ui_wait_for               { state: 'loaded' }
window_list               # assert length === 1
electron_main_state       # check window title
electron_ipc_send         { channel: 'save', payload: { id: 42 } }
app_stop
```

Or, if you want IPC assertion rather than fire-and-forget:
```
electron_ipc_listen   { channels: ['save'] }
electron_ipc_send     { channel: 'save', payload: { id: 42 } }
electron_ipc_assert   { channel: 'save', calledWith: { id: 42 }, calledTimes: 1 }
```

## Caveats

- `app_evaluate_main` requires `ALLOW_MAIN_EVAL=1` (intentionally gated).
- `electron_ipc_send` is fire-and-forget from the renderer; for round-trip use `electron_ipc_invoke_renderer` or `electron_ipc_invoke_main`.
- HAR / video recording require launch mode.

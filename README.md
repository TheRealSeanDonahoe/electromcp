# electron-playwright-mcp

> Connect Claude to any Electron app — visual QA, debugging, testing, and full automation

## Why

The typical QA loop with Claude is manual: run your app, take a screenshot, paste it into the chat, describe what looks wrong, make a change, repeat. `electron-playwright-mcp` closes that loop. Claude connects directly to your Electron app via Playwright and CDP, sees the live UI, runs your test suite, clicks through flows, reads console logs, and evaluates JavaScript in both the renderer and main processes — without you lifting a finger between iterations.

## Quick Start

```
npx electron-playwright-mcp
```

## Claude Desktop Config

```json
{
  "mcpServers": {
    "electron-playwright-mcp": {
      "command": "npx",
      "args": ["electron-playwright-mcp"]
    }
  }
}
```

## Tools

### App Lifecycle

| Tool | Description |
|------|-------------|
| `app_launch` | Launch an Electron app and connect to it via Playwright |
| `app_connect` | Attach to a running Electron app via CDP |
| `app_disconnect` | Disconnect from the current app without stopping it |
| `app_stop` | Stop the Electron app and disconnect |
| `app_health` | Check connection health and current page state |

### Visual Inspection

| Tool | Description |
|------|-------------|
| `ui_screenshot` | Take a screenshot of the current window |
| `ui_accessibility_snapshot` | Returns the accessibility tree — cheaper than a screenshot, use this first |
| `ui_get_dom` | Get HTML content of the page or a specific element |
| `ui_observe` | Use when visual inspection is needed — returns screenshot for AI analysis |

### Interaction

| Tool | Description |
|------|-------------|
| `ui_click` | Click an element by selector |
| `ui_act` | Natural language interaction — find selector with `ui_accessibility_snapshot` first |
| `ui_type` | Type text into an element character by character |
| `ui_fill` | Fill an input with a value instantly (no delay) |
| `ui_press` | Press a key, optionally focused on a specific element |
| `ui_hover` | Hover over an element |
| `ui_scroll` | Scroll the page or an element in a direction |
| `ui_wait_for` | Wait for an element to reach a specific state |
| `ui_get_element` | Get text, value, attributes, bounding box, visibility, and enabled state for an element |

### Debugging

| Tool | Description |
|------|-------------|
| `app_console_logs` | Retrieve console logs from renderer and/or main process |
| `app_evaluate_renderer` | Run JavaScript in the renderer process |
| `app_evaluate_main` | Run JavaScript in the main process (requires `ALLOW_MAIN_EVAL=1`) |
| `app_crash_status` | Check if the renderer has crashed since last reset |
| `app_crash_reset` | Reset the crash flag so future `app_crash_status` checks start fresh |

### Test Runner

| Tool | Description |
|------|-------------|
| `test_run` | Run a test command and return pass/fail counts and output |
| `test_run_file` | Run tests in a specific file using jest, vitest, or playwright |
| `test_run_grep` | Run tests matching a name pattern using jest or vitest |
| `test_get_results` | Return results from the last test run |

### Window Management

| Tool | Description |
|------|-------------|
| `window_list` | List all open windows with index, title, and URL |
| `window_switch` | Switch focus to a window by index or title/URL substring |
| `window_get_by_title` | Find the first window whose title contains a given string |

### Electron-Specific

| Tool | Description |
|------|-------------|
| `electron_ipc_send` | Send a message on an IPC channel via `ipcRenderer` |
| `electron_stub_dialog` | Stub native OS file pickers and dialogs before triggering them |
| `electron_on_crash` | Wait until a renderer crash is detected or the timeout elapses |

### Batch & Recording

| Tool | Description |
|------|-------------|
| `batch_run` | Execute a list of `{tool, args}` steps in order |
| `app_record_har` | Start HAR recording (must be enabled at launch time) |
| `app_stop_har` | Stop HAR recording |

## How Claude Uses This

**Test mode** — Claude calls `test_run` or `test_run_file`, reads pass/fail output, and iterates on your code until tests pass.

**Automation mode** — Claude calls `ui_accessibility_snapshot` to map the current UI, then drives it with `ui_click`, `ui_type`, `ui_fill`, and `ui_press` to navigate flows and verify state.

**Visual QA mode** — Claude calls `ui_screenshot` and `ui_observe` to inspect the rendered UI, then describes what looks wrong, flags regressions, or confirms expected appearance.

Claude picks the right mode based on the task. Visual tools are used when structural inspection is insufficient, not by default.

## Connecting to Your App

**Launch from source:**

```json
{
  "tool": "app_launch",
  "args": {
    "command": "npx electron .",
    "cwd": "/path/to/your/app"
  }
}
```

**Attach to a running app:**

```json
{
  "tool": "app_connect",
  "args": {
    "port": 9222
  }
}
```

For CDP attach, your app must start with `--remote-debugging-port`. Add it to your launch script:

```json
{
  "scripts": {
    "start:debug": "electron . --remote-debugging-port=9222"
  }
}
```

Or pass it programmatically in `main.js`:

```js
app.commandLine.appendSwitch('remote-debugging-port', '9222');
```

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `ALLOW_MAIN_EVAL` | unset | Set to `1` to enable `app_evaluate_main` (runs JS in the main process) |

## Development

```
npm install
npm run build
npm run dev
```

Run tests:

```
npm test
```

## License

MIT

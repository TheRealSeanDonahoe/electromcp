# Playwright Electron MCP: Landscape, Tool Inventory & Gap Analysis

> Research date: 2026-05-01. Covers all known public implementations.

---

## 1. How Playwright Connects to Electron (Technical Foundation)

Playwright uses Electron's built-in CDP (Chrome DevTools Protocol) bridge.

**Launch mode** (`electron.launch()`):
- Spawns Electron with `--remote-debugging-port=0`
- Playwright reads the allocated port from the app's stderr
- Establishes a CDP connection over that port
- `executablePath` defaults to `node_modules/.bin/electron`; for packaged apps pass path to binary (`.app/Contents/MacOS/AppName` on macOS, `.exe` on Windows)
- Use `electron-playwright-helpers`'s `findLatestBuild()` + `parseElectronApp()` to resolve the path automatically from `out/`

**CDP connect mode** (`chromium.connectOverCDP('http://localhost:9222')`):
- Attaches to an already-running Electron app started with `--remote-debugging-port=9222`
- Significantly lower fidelity than the full Playwright protocol (no auto-wait, no built-in routing reliability)
- Preferred for dev workflow where hot-reload must survive between tests

**Key launch options** (on `electron.launch()`):
```
executablePath, args, cwd, env
acceptDownloads, bypassCSP, chromiumSandbox
colorScheme, locale, offline, geolocation, httpCredentials
extraHTTPHeaders, ignoreHTTPSErrors
recordHar, recordVideo, artifactsDir
```

**Critical gotcha — Electron 27+ flakiness:**
`electronApp.evaluate()` and `page.evaluate()` started throwing "context or browser has been closed" / "Promise was collected" errors seemingly at random from Electron 27 onward. Not a Playwright bug — caused by V8 GC collecting JS handles. Mitigation: wrap all `evaluate()` calls in retry loops (electron-playwright-helpers v2 does this automatically).

---

## 2. Official Playwright ElectronApplication API

Class: `ElectronApplication` (experimental)

| Method | Description |
|--------|-------------|
| `evaluate(fn, arg?)` | Run code in main process; `fn` receives `require('electron')` result |
| `evaluateHandle(fn, arg?)` | Same but returns JSHandle |
| `firstWindow([options])` | Wait for first BrowserWindow to open (timeout default 30s) |
| `windows()` | Array of all open Page objects |
| `context()` | Returns BrowserContext (for routing, storage, etc.) |
| `browserWindow(page)` | Returns BrowserWindow JSHandle for a given Page |
| `process()` | Returns the Node.js ChildProcess of the main process |
| `waitForEvent(event, predicate?)` | Wait for 'window' or 'close' events |
| `close()` | Close the application |

Events:
- `close` — main process terminated
- `console` (added v1.42) — ConsoleMessage from **main process only**
- `window` — new BrowserWindow opened

---

## 3. Existing MCP Server Inventory

### 3A. Official: `@playwright/mcp` (microsoft)

Pure browser automation — **no Electron-specific tools at all**. Supports `--browser electron` flag to launch Electron as a browser target but treats it identically to Chromium. All tools are `browser_*` prefixed.

**Core automation tools (always on):**
- `browser_snapshot` — accessibility tree capture (default mode, not screenshot)
- `browser_take_screenshot` — PNG/JPEG, fullPage or element
- `browser_click`, `browser_double_click`, `browser_hover`
- `browser_type`, `browser_fill_form`, `browser_select_option`
- `browser_press_key`, `browser_drag`, `browser_drop`
- `browser_navigate`, `browser_navigate_back`
- `browser_evaluate` — JS in renderer
- `browser_wait_for` — text/textGone/time
- `browser_resize` — viewport resize
- `browser_handle_dialog` — accept/dismiss JS dialogs (NOT native OS dialogs)
- `browser_file_upload` — file chooser (HTML `<input type=file>` only)
- `browser_console_messages` — renderer console only
- `browser_network_requests`, `browser_network_request` — list/detail
- `browser_close`
- `browser_run_code_unsafe` — raw Playwright code execution

**Opt-in capability groups:**
- `tabs`: `browser_tabs` (list/create/close/select)
- `network`: `browser_route`, `browser_route_list`, `browser_unroute`, `browser_network_state_set`
- `storage`: Full cookie CRUD, localStorage CRUD, sessionStorage CRUD, `browser_storage_state`, `browser_set_storage_state`
- `devtools`: `browser_annotate`, `browser_highlight`, `browser_hide_highlight`, `browser_resume` (step debugger), `browser_start_tracing`, `browser_stop_tracing`, `browser_start_video`, `browser_stop_video`, `browser_video_chapter`
- `vision` (coordinate mode): `browser_mouse_click_xy`, `browser_mouse_down/up`, `browser_mouse_move_xy`, `browser_mouse_drag_xy`, `browser_mouse_wheel`
- `config`: `browser_get_config`

**Total: ~45 tools**

---

### 3B. `@robertn702/playwright-mcp-electron`

Fork of the official `@playwright/mcp` with one Electron addition:
- `electron_evaluate` — execute JS in Electron main process (wraps `electronApp.evaluate()`)

Everything else is identical to the official package. Advertises "window management" but this is just the standard `browser_tabs` / `windows()` access — not dedicated multi-window tools.

---

### 3C. `electron-test-mcp` (lazy-dinosaur)

Minimal but clean Electron-first design. Two connection modes (CDP connect + launch).

**Connection:**
- `connect` — attach to running app via CDP port
- `disconnect` — detach (app keeps running)
- `launch` — launch fresh instance (supports `headless: true`)
- `close` — terminate launched app

**Interaction:**
- `click`, `fill`, `type`, `hover`, `press`, `drag`, `selectOption`

**Inspection:**
- `screenshot`, `snapshot` (a11y tree), `getText`, `getAttribute`, `isVisible`, `count`

**Advanced:**
- `wait` — wait for element state
- `evaluate` — renderer JS
- `evaluateMain` — **main process JS (launch mode only)**

**Total: ~18 tools. No network, no storage, no IPC, no menu/tray, no multi-window.**

---

### 3D. `electron-playwright-mcp` (fracalo)

CDP-connect-only (attaches to running app). Standard `browser_*` tool set matching the official package minus tabs/network/storage caps. No Electron-specific additions beyond connecting to an Electron app binary.

---

### 3E. `@kanishka-namdeo/electron-mcp-server` (44 tools — most complete)

Most feature-rich of any existing implementation.

**App Lifecycle (4):** `launch_electron_app`, `connect_to_electron_cdp`, `close_session`, `list_sessions`

**Element Interaction (10):** `navigate`, `click`, `fill`, `select`, `get_text`, `screenshot`, `wait_for_selector`, `execute` (renderer JS), `get_page_info`

**Main Process & Window Control (8):**
- `execute_main_process_script`
- `get_main_window_info`, `focus_main_window`, `minimize_main_window`, `maximize_main_window`
- `get_unresponsive_callstack`, `get_shared_dictionary_info`, `clear_shared_dictionary_cache`

**Visual Testing & Accessibility (11):**
- `take_screenshot`, `capture_element_screenshot`
- `compare_screenshots` — **baseline comparison** (unique feature)
- `get_viewport_size`, `set_viewport_size`
- `get_accessibility_tree`, `get_accessibility_snapshot`
- `find_accessible_node` (role/name + fuzzy matching), `interact_accessible_node`

**Advanced CDP (12):**
- `emulate_network_conditions`, `reset_network_conditions`
- `set_geolocation`, `clear_geolocation`
- `set_device_metrics`
- `get_console_messages` — **captures main process console via CDP**
- `get_performance_metrics`
- `clear_browser_cache`
- `get_user_agent`
- `get_navigation_history`, `restore_navigation_history` (CDP-backed)
- `get_protocol_info`

**Codegen (3):** `start_recording`, `stop_recording`, `export_recording_as_test`

**Missing even here:** IPC intercept, menu automation, tray automation, native dialog stubs, app crash detection, multi-window explicit management, HAR recording, video recording, main-process console event streaming.

---

### 3F. `electron-playwright-helpers` (spaceagetv) — Library, not MCP

Not an MCP server but the most complete Electron test utility library. Relevant because it documents what's possible to expose:

**IPC utilities:** `ipcMainEmit`, `ipcMainCallFirstListener`, `ipcMainInvokeHandler`, `ipcRendererSend`, `ipcRendererInvoke`, `ipcRendererCallFirstListener`, `ipcRendererEmit`

**Menu utilities:** `clickMenuItemById`, `clickMenuItem`, `getMenuItemById`, `getMenuItemAttribute`, `getApplicationMenu`, `findMenuItem`, `waitForMenuItem`, `waitForMenuItemStatus`

**Dialog stubs:** `stubDialog`, `stubMultipleDialogs`, `stubAllDialogs`, `stubDialogMatchers` (conditional matching), `clearDialogMatchers`

**App utilities:** `findLatestBuild`, `parseElectronApp`, `electronWaitForFunction`, `retry`, `retryUntilTruthy`

**Window utilities:** `getWindowByUrl`, `getWindowByTitle`, `getWindowByMatcher`, `waitForWindowByUrl`, `waitForWindowByTitle`

---

## 4. Gap Analysis

### 4A. Gaps in ALL existing MCP servers

| Capability | Status | Notes |
|-----------|--------|-------|
| **IPC interception (listen/emit)** | MISSING | No MCP server exposes ipcMain/ipcRenderer intercept. Requires `nodeIntegration: true` + `contextIsolation: false` to do from renderer side. From main side uses `evaluate()`. electron-playwright-helpers does this as a library. |
| **App menu automation** | MISSING | `clickMenuItemById` etc. only via `evaluate()` + electron-playwright-helpers. No dedicated MCP tool. Only `Menu.getApplicationMenu()` works; context menus and window-specific menus (Win/Linux) have no programmatic access — requires Electron-side fix (`Menu.getContextMenu()` doesn't exist yet). |
| **System tray automation** | MISSING | Playwright has zero tray support. Issue #32941 open since 2023. `electronApp.close()` issue #20016: doesn't work for apps that hide-to-tray instead of quit. Workaround: `electronApp.evaluate(({app}) => app.quit())`. No MCP tool exists. |
| **Native dialog handling** | STUB ONLY | `dialog.showOpenDialog` / `showSaveDialog` / `showMessageBox` are OS-native windows — Playwright cannot interact with them. Only solution: stub via `evaluate()` before they're called. HTML `<input type=file>` works fine. No MCP tool for pre-stubbing native dialogs. |
| **App crash detection** | MISSING | `page.on('crash')` exists in Playwright. `electronApp.on('close')` fires on clean exit. No MCP tool surfaces crash events or renderer crash state. |
| **Multi-window explicit management** | PARTIAL | `windows()` + `waitForEvent('window')` available. No MCP tool for "get window by title", "get window by URL", "wait for window matching pattern". kanishka only exposes main window controls. |
| **Main-process console streaming** | PARTIAL | kanishka has `get_console_messages` (polling). `electronApp.on('console')` added in Playwright v1.42 allows real-time streaming. No MCP server streams this as a live feed. |
| **HAR recording** | MISSING | `recordHar` launch option exists in Playwright. No MCP tool exposes it for Electron context. |
| **Video recording** | MISSING FROM ELECTRON | Official `@playwright/mcp` has `browser_start_video` but this is not surfaced in any Electron-specific server. |
| **App binary auto-discovery** | MISSING | `parseElectronApp()` + `findLatestBuild()` pattern from electron-playwright-helpers not in any MCP. User must hardcode `executablePath`. |
| **Electron version / app version query** | MISSING | `app.getVersion()`, `process.versions.electron` accessible via `evaluate()` but no dedicated tool. |
| **IPC message spy/recorder** | MISSING | No mechanism to passively record all IPC traffic between main and renderer. Fundamental gap for debugging. |
| **Notification automation** | MISSING | Electron Notifications API — no programmatic access via Playwright. |
| **Global shortcut testing** | MISSING | `globalShortcut` module only accessible via `evaluate()`. No MCP tool. |
| **Protocol handler testing** | MISSING | Custom URL scheme handling (`app.setAsDefaultProtocolClient`) — no MCP exposure. |
| **Auto-updater interaction** | MISSING | `autoUpdater` events and controls — none exposed. |
| **Session/partition management** | MISSING | Electron's multiple session/partition support for renderer isolation — not in any MCP. |
| **Power monitor events** | MISSING | `powerMonitor` (suspend, resume, on-battery) — no MCP tool. |
| **Safe storage** | MISSING | `safeStorage` encrypt/decrypt — no MCP tool. |

---

### 4B. Gaps present in MOST but fixed in ONE server

| Capability | Where it exists | Notes |
|-----------|----------------|-------|
| Screenshot baseline comparison | kanishka only | Other servers just capture, no compare |
| CDP network emulation | kanishka only | offline/slow-3G/fast-3G emulation |
| CDP geolocation override | kanishka only | Others have launch-time geolocation via `electron.launch()` options |
| Performance metrics | kanishka only | CDP `Performance.getMetrics` |
| Session multiplexing | kanishka only | UUID-tracked concurrent sessions |
| Codegen / test recording | kanishka only | Record user flows, export as Playwright test |
| App lifecycle dual-mode (launch + CDP) | kanishka + electron-test-mcp | Official fork only does browser-mode |
| Main process evaluation | robertn702, kanishka, electron-test-mcp | Official `@playwright/mcp` has none |
| Accessibility role-based interaction | kanishka only | `find_accessible_node` with fuzzy matching |

---

### 4C. Quality / reliability gaps

1. **Electron 27+ evaluate() flakiness** — only electron-playwright-helpers v2 has built-in retry. No MCP server handles this transparently.

2. **Leaky IPC handler hang** — issue #39248: if app has a persistent `ipcMain.handle()` that never resolves, `electronApp.close()` hangs indefinitely on Linux/Windows. No MCP server implements a force-kill fallback.

3. **`firstWindow()` timeout** — issue #27658/#19796: race condition where `firstWindow()` times out because window event fires during initialization before listener is attached. No MCP server has a workaround.

4. **CDP connect mode limitations** — `page.route()` and `page.waitForResponse()` work differently (lower fidelity) when connected via CDP vs full Playwright protocol. Only `electron-test-mcp` documents this tradeoff.

5. **No headless CI mode in most servers** — only `electron-test-mcp` surfaces `headless: true` as a launch parameter. Others require user to set env vars or pass `--headless` args manually.

---

## 5. What a "Definitive" Combined Version Must Add

Priority order based on frequency of user pain:

### Must-have (P0)
1. **Dual connection mode** — both `launch` (with headless option, env vars, executablePath auto-discovery) and `connect_cdp` (with retry + IPv6/IPv4 fallback)
2. **Main process evaluate** — with built-in Electron 27+ retry logic
3. **IPC tools** — `ipc_send` (renderer→main), `ipc_invoke` (renderer→main), `ipc_emit_main` (main→listeners), `ipc_invoke_handler` (call main handle()), `ipc_listen` (register spy)
4. **Menu tools** — `menu_get_application_menu`, `menu_click_item_by_id`, `menu_find_item`, `menu_wait_for_item`, `menu_get_item_attribute`
5. **Dialog stub tools** — `dialog_stub` (pre-stub before OS dialog appears), `dialog_stub_conditional` (matchers), `dialog_clear_stubs`
6. **Multi-window tools** — `window_list`, `window_get_by_title`, `window_get_by_url`, `window_wait_for`, `window_focus`, `window_close`
7. **App crash/close detection** — `app_wait_for_crash`, `app_is_running`, surface `page.on('crash')` events

### Should-have (P1)
8. **Main process console streaming** — `console_get_main_process` using `electronApp.on('console')` (v1.42+)
9. **Network emulation** — CDP-backed offline/slow network modes
10. **Screenshot comparison** — capture + baseline diff
11. **App metadata** — `app_get_version`, `app_get_path`, `app_get_name`
12. **Tray workarounds** — `app_quit` (calls `app.quit()` via evaluate, not window close), `tray_get_info` (via evaluate on Tray instance)
13. **Session management** — multiple concurrent sessions with UUIDs
14. **Codegen** — record and export as Playwright test

### Nice-to-have (P2)
15. **HAR recording** — `har_start`, `har_stop`
16. **Video recording** — surface official `browser_start_video` in Electron context
17. **Global shortcuts** — `shortcut_register_test`, `shortcut_trigger`
18. **Protocol handler** — `protocol_intercept`, `protocol_clear`
19. **Performance metrics** — CDP `Performance.getMetrics`
20. **Session/partition isolation** — launch with custom `session.defaultSession` partition

---

## 6. Source URLs

- [playwright-mcp (official)](https://github.com/microsoft/playwright-mcp)
- [robertn702/playwright-mcp-electron](https://github.com/robertn702/playwright-mcp-electron)
- [lazy-dinosaur/electron-test-mcp](https://github.com/lazy-dinosaur/electron-test-mcp)
- [fracalo/electron-playwright-mcp](https://github.com/fracalo/electron-playwright-mcp)
- [kanishka-namdeo/electron-mcp](https://github.com/kanishka-namdeo/electron-mcp)
- [spaceagetv/electron-playwright-helpers](https://github.com/spaceagetv/electron-playwright-helpers)
- [Playwright ElectronApplication API](https://playwright.dev/docs/api/class-electronapplication)
- [Playwright Electron.launch() API](https://playwright.dev/docs/api/class-electron)
- [Playwright issue #39248 — leaky IPC hang](https://github.com/microsoft/playwright/issues/39248)
- [Playwright issue #32941 — tray support](https://github.com/microsoft/playwright/issues/32941)
- [Playwright issue #5013 — native file dialog](https://github.com/microsoft/playwright/issues/5013)
- [Playwright issue #11100 — context menu](https://github.com/microsoft/playwright/issues/11100)
- [Playwright issue #20016 — close() vs tray apps](https://github.com/microsoft/playwright/issues/20016)

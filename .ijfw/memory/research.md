# Research: Playwright Electron MCP

## 1. Market Landscape

The official `@playwright/mcp` (31,850 stars, Microsoft) deliberately excludes Electron — a feature request PR (#1291) was submitted and **closed without merging (Dec 30, 2025)**. This is a deliberate decision, not an oversight. It creates a clear, endorsed gap for a community project.

All existing Electron MCPs are low-star (0–12), none fully combine complete tool coverage + tests + npm publishing + multi-session + solid reliability.

## 2. Top Repos Ranked

| Repo | Stars | npm | Tools | Tests | Active |
|---|---|---|---|---|---|
| `microsoft/playwright-mcp` | 31,850 | `@playwright/mcp` | ~45 browser | Yes | Daily |
| `mesomya/electron-driver` | 2 | `electron-driver` | **38 Electron** | No | Apr 2026 |
| `robertn702/playwright-mcp-electron` | 12 | `@robertn702/playwright-mcp-electron` | 46 browser + 5 Electron | Yes | Apr 2026 |
| `frozename/electron-mcp` | 1 | None | ~15 multi-session | ? | Apr 2026 |
| `kanishka-namdeo/electron-mcp` | 0 | `@kanishka-namdeo/electron-mcp-server` | 44 CDP-heavy | ? | Feb 2026 |
| `fracalo/electron-playwright-mcp` | 1 | `electron-playwright-mcp` | 15 live-attach | ? | Apr 2026 |
| `mykhlv/vscode-playwright-mcp` | 0 | `vscode-playwright-mcp` | 26 VS Code only | No | Mar 2026 |

## 3. Technical: How Playwright Connects to Electron

Two modes:
- **`electron.launch()`** — Playwright spawns Electron, injects `--remote-debugging-port=0`, reads port from stderr. Full fidelity: `page.route()`, auto-wait, all Playwright APIs work.
- **`chromium.connectOverCDP(url)`** — Attaches to a running app. Degraded: `page.route()` and auto-wait do not work.

**Use `electron.launch()` as primary. Support `connectOverCDP` as secondary for running apps.**

### Critical Electron 27+ Bug
`evaluate()` randomly throws "context or browser has been closed" due to V8 GC. No existing MCP server handles this. **Must wrap all `evaluate()` calls in retry loops with backoff.**

## 4. Complete Tool Inventory (Cross-Repo)

### Lifecycle
- `start_app` / `stop_app` / `force_quit` (with timeout for leaky IPC hang)
- `get_app_info`

### UI Interaction
- `click`, `type`, `hover`, `drag`, `press`, `press_sequence`, `clear_input`
- `select_option`, `check`, `uncheck`, `scroll`, `scroll_into_view`
- `drop_file`, `set_input_files`

### State Reading
- `screenshot` (base64 PNG)
- `accessibility_snapshot` (a11y tree)
- `get_text`, `get_attribute`, `get_value`, `get_bbox`, `get_computed_style`
- `exists`, `focused_element`, `elements_list`
- `wait_for_selector`, `wait`

### Window Management
- `list_windows`, `switch_window`
- ❌ Missing: `get_window_by_title`, `wait_for_window_by_url`

### Console & Logs
- `get_console_logs` (renderer + main, rolling buffer)
- ❌ Missing: live streaming via `electronApp.on('console')` (Playwright v1.42)

### Main Process
- `evaluate_main` (gated behind env flag for safety)

## 5. Gaps Nobody Has Built Yet

All of these are buildable with Playwright's existing API — nobody has surfaced them in MCP tools:

1. **IPC interception** — spy on `ipcMain`/`ipcRenderer` send/invoke calls. Must use `evaluate()` + mock injection.
2. **Native dialog stubbing** — `showOpenDialog`/`showSaveDialog` open native OS windows Playwright can't click. Stub them pre-open via `evaluate()` to return mock paths.
3. **App crash detection** — `page.on('crash')` event exists. No MCP surfaces it.
4. **Window by title/URL** — `getWindowByTitle(title)`, `waitForWindowByUrl(urlPattern)`.
5. **Menu automation** — `Menu.getApplicationMenu()` via evaluate. Context menus are a Playwright limitation (open issue #32941).
6. **System tray** — Playwright can't click tray. Must call `app.quit()` via evaluate for tray apps.
7. **Force-quit with timeout** — Handles Electron 27+ hang (issue #39248) where `close()` never resolves.
8. **HAR recording** — Playwright supports it, no MCP tool exposes it.

## 6. MCP Standards (SDK)

- **Package:** `@modelcontextprotocol/sdk@1.29.0`
- **Stack:** TypeScript, Zod v4, `"type": "module"`, Node 18+
- **Transport:** `StdioServerTransport` (all desktop/automation MCPs use stdio)
- **Tool names:** `snake_case` verbs — `launch_app`, `take_screenshot`, `click_element`
- **Screenshots:** Always `{ type: 'image', data: base64, mimeType: 'image/png' }` — never file paths
- **Errors:** Throw `new Error('...')` — SDK wraps as `isError: true`
- **Annotations:** `readOnlyHint`, `destructiveHint`, `idempotentHint` per tool
- **bin entry** required for `npx` install UX

## 7. Naming Options

- `electron-playwright-mcp` — matches search patterns, npm-available
- `playwright-electron-mcp` — Playwright-first
- `electron-mcp` — shortest, most memorable

## 8. Key Registries to Submit To

- `registry.modelcontextprotocol.io` (official)
- `glama.ai/mcp/servers` (add score badge to README)
- `punkpeye/awesome-mcp-servers` (GitHub PR to curated list)

## 9. Strategic Synthesis

**Best combination strategy:**
1. Start with `robertn702/playwright-mcp-electron` base (inherits full `@playwright/mcp` tool set + has tests)
2. Graft in `mesomya/electron-driver`'s 38 Electron-specific tools (best documented, most complete)
3. Add `frozename/electron-mcp`'s multi-session architecture (hermetic launches, UUID sessions)
4. Add `kanishka-namdeo/electron-mcp`'s CDP depth (performance monitoring, network emulation, test codegen)
5. Fix the Electron 27+ evaluate() retry bug (none of them do this)
6. Add the 8 missing gap tools (IPC spy, dialog stubbing, crash detection, window-by-title, tray, force-quit)
7. Write real tests (only robertn702 has any)
8. Publish to npm with proper `bin` entry
9. Add Glama badge, tool table in README, Claude Desktop config snippet

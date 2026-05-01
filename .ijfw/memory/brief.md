# Brief: electron-playwright-mcp

## Goal
A complete AI-to-Electron bridge. Connect Claude to any running Electron app to run tests, execute smoke/E2E flows, visually inspect UI, debug issues, and control the app — all without modifying the target app. The visual component is one mode among many; the MCP picks the right tool for the task.

## The Three Modes
1. **Test runner** — run unit/integration/E2E tests, return results, surface failures
2. **Automation** — click through flows, fill forms, navigate screens, reproduce bugs
3. **Visual QA** — screenshot + AI observation when visual inspection is the right approach (layout issues, design incongruence, onboarding flow checks)

Claude picks the mode. Visual costs more (AI vision call) so it's used when explicitly needed or when other modes can't diagnose the problem.

## Problem Being Solved
Debugging and QA on Electron apps requires manually running tests, copy-pasting screenshots, and narrating problems back to Claude. This MCP closes that loop: Claude connects to the live app, runs tests directly, navigates it autonomously, takes screenshots when needed, and diagnoses issues without human relay.

## Use Cases
- **Visual QA**: "Does this onboarding flow look visually consistent across all steps?"
- **Debugging**: "What's the console showing? What's the DOM state when this crashes?"
- **Smoke testing**: Connect to a running build, click through key flows, report what breaks
- **E2E testing**: Drive the app through a full user journey, verify at each step
- **Test runner**: Run the project's existing test suite, surface failures with context
- **Regression checking**: "Did the last code change break anything?"

## Connection Architecture (from tradingview-mcp blueprint)
- **Running app (binary/installed)**: CDP via `chrome-remote-interface` → `http://localhost:PORT/json/list` → filter to correct window → `Runtime.evaluate()` into renderer
- **Dev mode app**: `playwright.electron.launch(executablePath, args)` with `--remote-debugging-port=0`
- **Singleton client + liveness ping**: one connection, auto-reconnects on each tool call if dead
- **`safeString()` injection guard**: all user input sanitized before interpolation into eval'd JS
- Playwright layer handles screenshots, a11y trees, page interaction; CDP handles main-process JS

## Stack
- `@modelcontextprotocol/sdk@1.29.0` (stdio transport)
- `playwright` — `electron.launch()` for dev mode; CDP connect for running apps
- `chrome-remote-interface` — CDP connection (proven pattern from tradingview-mcp)
- `@browserbasehq/stagehand` — `observe()` for visual interpretation, `act()` for natural-language interaction
- TypeScript, Zod v4, `"type": "module"`, Node 18+

## Name
- Repo: `electron-playwright-mcp`
- npm: `electron-playwright-mcp`
- Bin: `npx electron-playwright-mcp`

## Tool Groups

### App Lifecycle
- `app_launch(executablePath, args, debugPort?)` — launch with `--remote-debugging-port`
- `app_connect(port|executablePath)` — attach to running app via CDP
- `app_disconnect()` — clean disconnect
- `app_stop(timeoutMs?)` — graceful quit with force-kill fallback
- `app_health()` — ping connection liveness, return app info

### Test Running
- `test_run(command, cwd?)` — run test command (jest, vitest, playwright test), stream output
- `test_get_results()` — parse + return last test run results (pass/fail/errors)
- `test_run_file(filePath)` — run a single test file
- `test_run_grep(pattern)` — run tests matching a name pattern

### Visual (screenshot mode)
- `ui_screenshot(windowIndex?)` — base64 PNG of current window
- `ui_observe(question)` — Stagehand: "what's on screen?", "does this look broken?"
- `ui_accessibility_snapshot()` — full a11y tree (cheaper than screenshot, use first)
- `ui_get_dom(selector?)` — rendered HTML of page or element

### Navigation & Interaction
- `ui_click(selector)` — click element by CSS selector
- `ui_act(instruction)` — Stagehand: click by natural language ("click the Save button")
- `ui_type(selector, text)` — type into input
- `ui_fill(selector, text)` — fill form field (clears first)
- `ui_press(key)` — keyboard event (Enter, Tab, Escape, etc.)
- `ui_hover(selector)` — hover
- `ui_scroll(direction, amount)` — scroll
- `ui_wait_for(selector, timeoutMs?)` — wait for element
- `ui_extract(description, schema)` — Stagehand: pull structured data from UI

### Observation & Debugging
- `app_console_logs(processType?, limit?)` — renderer + main logs, rolling buffer
- `ui_get_element(selector)` — text, value, attributes, bbox, visibility
- `ui_find(description)` — Stagehand: locate element by natural language
- `app_evaluate_renderer(script)` — run JS in renderer (with Electron 27+ retry loop)
- `app_evaluate_main(script)` — run JS in main process (env-gated: ALLOW_MAIN_EVAL=1)

### Window Management
- `window_list()` — all BrowserWindows: title, URL, size, index
- `window_switch(titleOrIndex)` — focus window
- `window_get_by_title(title)` — get window matching title

### Electron-Specific
- `electron_ipc_send(channel, ...args)` — send IPC to main
- `electron_stub_dialog(type, returnValue)` — pre-stub showOpenDialog/showSaveDialog
- `electron_on_crash()` — arm crash detector

### Batch & Meta
- `batch_run(steps)` — run a sequence of tool calls in order, return all results
- `app_record_har(outputPath?)` — start HAR network recording
- `app_stop_har()` — stop + return HAR JSON

## Server Instructions Block
A ~300 word embedded guide (in the MCP `instructions` field) that tells Claude:
- Start with `app_health()` before any other tool
- Use `ui_accessibility_snapshot()` before `ui_screenshot()` — it's cheaper
- Use `ui_screenshot()` + `ui_observe()` only when visual is the question
- Use `test_run()` when the task is "check if tests pass"
- Use `batch_run()` for multi-step flows

## Acceptance Criteria
- [ ] `npx electron-playwright-mcp` works out of the box
- [ ] Connects to a running Electron app via CDP port OR `--remote-debugging-port` launch
- [ ] `ui_screenshot` returns base64 PNG visible in Claude's context
- [ ] All `evaluate_*` calls retry on Electron 27+ V8 GC error
- [ ] `test_run` executes a test command and returns structured pass/fail
- [ ] `window_list` + `window_switch` work for multi-window apps
- [ ] `ui_observe` (Stagehand) returns useful UI description
- [ ] Console logs captured from renderer + main process
- [ ] `safeString()` guard on all user input passed to `evaluate()`
- [ ] Claude Desktop config snippet in README
- [ ] Tool table in README
- [ ] Real tests (lifecycle, screenshot, navigation, test runner)
- [ ] Published to npm with `bin` entry

## Constraints
- Electron-only (no generic browser mode)
- Stdio transport, Node 18+
- MIT license
- `ALLOW_MAIN_EVAL=1` env flag required for `app_evaluate_main` (safety gate)

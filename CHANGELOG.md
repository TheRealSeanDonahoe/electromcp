# Changelog

All notable changes to ElectroMCP are documented here. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [2.0.0] — 2026-05-02

The universal AI automation layer for Electron. v2.0 closes 18 parity gaps against WDIO / Spectron / kanishka MCP / halilural MCP / electron-playwright-helpers, ships six green-field moats nobody else had built, pulls in every v2.1 deferral, and lands four recipe packages (Slack, Discord, Notion, Linear) wrapped in a security pipeline that won't ship a privacy disaster.

### Added

**W1 — Foundation (M0 zero-config launch)**
- T0.1 Auto-resolve `executablePath` in `app_launch` — 5-step resolution chain (`appBinaryPath` → `appEntryPoint` → electron-forge → electron-builder → `node_modules/.bin/electron` + `package.json#main`).
- T0.2 Six archetype test fixtures: `raw-dev`, `forge-app`, `forge6-app`, `builder-app`, `vite-app`, `quasar-app`.
- T0.3 Structured failure messages on launch — every path attempted + reason + suggested compile command.
- T1.3 `autoXvfb` + AppArmor handling for Linux CI.

**W2 — Spike gates**
- T0.4 Slack CDP-attach spike — GO verdict (recipes track unlocked).
- T0.5 Mock-substrate Babel/recast spike — GO verdict (T1.1 architectural bet validated).

**W3 — Mass parallel build**
- T1.1 Vitest-spy mock substrate (`tinyspy` + `@vitest/spy`) with cross-process serialization for assertions.
- T1.2 Auto-window-switch on active BrowserWindow (mirrors WDIO `ensureActiveWindowFocus`).
- T1.4 Multi-instance / multiremote support with per-instance window registry isolation.
- T1.5 Codegen export — `app_codegen_start` / `app_codegen_stop` / `app_codegen_export` (Playwright `.spec.ts` or replayable MCP transcript).
- T1.6 `app_network_emulate` — CDP `Network.emulateNetworkConditions` with offline/slow-3g/fast-3g/custom profiles.
- T1.7 Environment overrides — `app_set_geolocation`, `app_set_locale`, `app_set_timezone`, `app_set_color_scheme`.
- T1.8 `ui_click_text` — a11y-role+name first, text fallback (semantic locator).
- T1.9 Config presets — `app_launch({ preset: 'strict' | 'balanced' | 'permissive' | 'dev' })`.
- T5.1 `app_update_server_start` / `app_update_server_stop` — fake update server (electron-updater + Squirrel.Windows).
- T5.2 `app_update_simulate` + `app_update_set_scenario` — available / downloading / downloaded / corrupt / signature_mismatch / partial_download / rollback.
- T5.5 `app_deeplink_register` / `app_deeplink_unregister` — work around `setAsDefaultProtocolClient` dev-mode broken-ness on macOS / Linux / Windows.
- T5.6 `app_deeplink_fire` — warm start via `app.emit('open-url')` / `'second-instance'`.
- T5.7 `app_deeplink_simulate_cold_start` — relaunch with URL prepended to argv.
- T6.1 `app_perf_snapshot` — startup time + per-process metrics + RSS/heap + recent FPS sample.
- T6.2 `app_perf_trace_start` / `app_perf_trace_stop` — wraps `contentTracing` with named scenarios.
- T6.4 `ui_screenshot_match` — pixelmatch-based visual diff with auto-mask for titlebar / traffic lights.
- T8.1 `auth_scope` config schema + enforcement layer (per-recipe allowlist).
- T8.2 PII redaction filter — default for email / phone / credit-card / SSN.
- T8.3 Audit log infrastructure — append-only JSONL at `~/.electromcp/audit.log`.
- T8.4 Readonly-mode default for recipe write actions.

**W4 — Mock-dependent build**
- T1.10 `electron_ipc_invoke_main` / `electron_ipc_invoke_renderer` — full bidirectional IPC with capture (replaces fire-and-forget `electron_ipc_send`).
- T1.11 Matcher-based dialog stubs — match by title / buttons in addition to type.
- T2.1 `electron_clipboard_read` / `electron_clipboard_write`.
- T2.2 `electron_shell_open_external` with `stub: 'capture' | 'noop' | 'real'` mode.
- T2.3 `electron_app_get_path`.
- T2.4 `electron_app_get_metrics` — `getAppMetrics()` + `getProcessMemoryInfo()` per process.
- T2.5 `electron_main_state` — the marquee tool. One call returns BrowserWindows, ipcMain handlers, menu tree, Tray instances, app event log, locale, theme, isReady.
- T3.1 `electron_stub_menu` + `menu_click` — intercepts `Menu.setApplicationMenu` / `Menu.buildFromTemplate` at construction; walks captured tree to synthesize click callbacks.
- T3.2 `electron_stub_tray` + `tray_click` — wraps `Tray` constructor; synthesizes click / right-click / double-click events.
- T3.3 `electron_stub_notification` + `notification_assert` — wraps global `Notification`; captures title / body / silent / icon / actions.
- T3.4 `electron_stub_shell_open_external` — pure-JS `shell.openExternal` rewrite; capture / noop / real modes.
- T4.1 `electron_ipc_listen` — record `ipcMain.handle` / `ipcRenderer.send` traffic with channel filter.
- T4.2 `electron_ipc_traffic` — recorded events + timestamps + serialization-boundary diagnostics.
- T4.3 `electron_ipc_mock` — vitest-style handler mock for `ipcMain.handle` returns.
- T4.4 `electron_ipc_assert` — pass/fail matcher: `{ channel, calledWith?, calledTimes? }`.

**W5 — Wiring & assertions (and v2.1 deferrals pulled forward)**
- T3.5 `app_launch({ stubMode: 'auto' })` — single toggle wires dialog + menu + tray + notification + shell.openExternal stubs at boot.
- T4.5 `electron_ipc_replay` — replay a recorded trace to reproduce bugs from prod.
- T5.3 `app_update_assert_called` — assert updater hit fake server with expected url / headers / channel / times.
- T5.4 `app_squirrel_simulate` — relaunch with `--squirrel-firstrun` / `install` / `update` / `uninstall`.
- T5.8 `app_deeplink_assert` — assert scheme / path / params observed.
- T6.3 `app_perf_assert` — `expect(startup).toBeUnder(1500)` matcher with stable-baseline hashing.
- T6.5 Baseline storage layer — `.electromcp/baselines/<platform>/<name>.png` + diff PNG + side-by-side HTML report.
- T8.5 Token-leak assertion test — fails build if any recipe tool returns cookie / bearer / OAuth in output.
- v2.1 deferrals pulled into v2.0: `app_partitions`, `partition_snapshot`, `partition_assert_isolated`, `partition_clear` (multi-session), `browserview_list`, `browserview_evaluate`, `browserview_screenshot` (BrowserView shim via raw CDP), `app_attach_by_name` (process-name CDP attach), `app_screenshot_match_docker` (Docker-normalized visual regression).

**W6 — Recipe template + selector infrastructure**
- T7.0 `@electromcp/selector-tools` — `capture`, `pin`, `validate` for per-app-version selector pinning + fallback chain (`^x.y.*` → `^x.*` → warn).
- T7.1 `@electromcp/recipes-template` — reusable skeleton wired to all five security primitives + version-pinned selector loading + a11y-first strategy + opt-in vision fallback.

**W7 — Recipe packages**
- T7.2 `@electromcp/recipes-slack`: `slack_read_channel`, `slack_send_message`, `slack_search`, `slack_react`.
- T7.6 `@electromcp/recipes-discord`: `discord_read_channel`, `discord_send`, `discord_dm`.
- v2.1 deferrals pulled forward: `@electromcp/recipes-notion` (`notion_search`, `notion_create_page`, `notion_update_db_row`, `notion_export_db`) and `@electromcp/recipes-linear` (`linear_create_issue`, `linear_comment`, `linear_move_issue`, `linear_triage_inbox`).

**W8 — Multi-session + BrowserView + process attach** wiring (covered by tools listed under W5 above; called out separately because it landed in its own commit).

**W9 — Release prep**
- README.md rewritten around the v2.0 thesis.
- `docs/migration-from-wdio.md` and `docs/migration-from-spectron.md` shipped.
- This CHANGELOG.

### Breaking

- **`--remote-debugging-port` is opt-in.** v1.x and the early v2.0 builds appended `--remote-debugging-port=0` to every Electron launch unconditionally. Plain Playwright `_electron.launch` does NOT do this, and the divergence was linked to blank-renderer races on some apps (Chromium's CDP HTTP server racing Playwright's internal Inspector channel during first paint). v2.0 only adds the flag when `app_launch` is called with `enableRemoteDebugging: true` or an explicit `debugPort`. **Migration:** anyone using `browserview_*` tools, or any external CDP consumer that read the resolved DevTools port, must now opt in via `app_launch({ enableRemoteDebugging: true })`. The error message in the BrowserView shim now spells this out.
- **`electron_stub_menu` semantics tightened.** The auto-installed menu stub (when `stubMode: 'auto'`, the default for `balanced`/`permissive`/`dev` presets) now CALLS THROUGH to the native `Menu.setApplicationMenu` after recording, so the user app's menu still works during automation. The explicit `electron_stub_menu` MCP tool retains the original SUPPRESS behavior (records and returns null without invoking native). If you relied on the implicit auto-suppress, call `electron_stub_menu` explicitly.

### Fixed

- Blank white screen on launch on some apps (the canonical reproduction). Four fixes landed together: (a) `--remote-debugging-port` opt-in (above), (b) removed the pre-`firstWindow` `electronApp.evaluate(app.whenReady())` round-trip, (c) auto-stub install now waits for `domcontentloaded` (5s cap) before patching native APIs so it doesn't race renderer bootstrap, (d) menu stub call-through (above).
- `stopHar` and `stopVideo` no longer orphan the Electron process. Previously they closed the Playwright browser context but left the Electron main process running; now both are closed in sequence.
- `getConnectionLive`'s reconnect-after-crash path now re-installs auto stubs against the fresh Electron process. Previously `state.autoStubsInstalled` stayed `true` against a process with empty globals, breaking subsequent `menu_click` / `tray_click` / `notification_assert` calls.
- `_format.ts` instrumentation wrapper now surfaces unhandled tool errors as structured MCP error responses (via `errorResult`) instead of rethrowing, matching the contract every individual tool handler already implements.
- `stopApp`'s timeout fallback now drives `app.quit()` from the Electron main process via `electronApp.evaluate`. The previous fallback used `page.evaluate` with `globalThis.require('electron')`, which silently no-ops on apps with `contextIsolation: true` (the default since Electron 12). The fallback is also wrapped in a 2s timeout so a hung main process can't pin the MCP tool indefinitely.
- `stopApp`'s primary `setTimeout` is now cleared on the success path (was leaking a dangling timer for `timeoutMs` after every successful stop).
- Launch-error path (`firstWindow()` throws) now resets `harRecording` / `videoRecording` / `launchStartedAt` / `readyAt` so a follow-up launch on the same `instanceId` doesn't see stale flags.
- CDP-attach mode no longer leaks the primary Playwright `browser` handle when the first connection attempt throws and the chrome-remote-interface fallback is taken.
- Reconnect rejections are now wrapped in `ClassifiedError('connection', ...)` for symmetry with the primary connect path.
- `debugPort` and `app_connect`'s `port` are now range-validated as integers in `[0,65535]`.

### Changed

- **Unified bin.** The `electromcp-cli` bin (briefly available during the v2.0 prep cycle) has been folded into the unified `electromcp` bin. `electromcp` with no args still runs the MCP server (preserving the v1.x `.mcp.json` invocation `{ command: "npx", args: ["electromcp"] }`). `electromcp <tool>`, `electromcp init`, `electromcp --list`, and `electromcp --help` now route to the CLI. If you scripted against `electromcp-cli`, switch to `electromcp`.
- Package description rewritten to reflect the v2.0 multi-recipe + security-primitives architecture.
- `app_launch` no longer requires `executablePath` — auto-resolves across 6 archetypes, with structured failure messages when all paths fail.
- IPC story split: `electron_ipc_send` retained for fire-and-forget, but `electron_ipc_invoke_main` / `electron_ipc_invoke_renderer` are now the recommended round-trip primitives.
- `ALLOW_MAIN_EVAL` gate retained but presets (`dev` / `permissive`) can flip it implicitly.
- Default visual baselines are per-OS; Docker-normalized mode is opt-in via `app_screenshot_match_docker`.

### Removed

- The v1.2.0 `executablePath` footgun is gone. (Behavior preserved for backwards compat when explicitly passed.)

### Security

- All four recipe packages ship `mode: 'readonly'` by default. Write actions require explicit `mode: 'write'`.
- `auth_scope` allowlist enforced before any data-plane recipe action.
- PII (email / phone / credit-card / SSN) redacted by default from recipe returns.
- Append-only audit log at `~/.electromcp/audit.log` for every recipe call.
- Token-leak regression test fails the build if a recipe ever returns a cookie / bearer / OAuth token.

---

## [1.2.0] — earlier

- Added `app_record_video` / `app_stop_video`.
- README + hero polish.

## [1.1.0]

- Rebrand to ElectroMCP.

## [1.0.0]

- Initial release as `electron-playwright-mcp`.

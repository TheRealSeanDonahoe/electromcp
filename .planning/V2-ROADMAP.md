# ElectroMCP v2.0 Roadmap

**Date:** 2026-05-01
**Author:** Sean + Claude (research synthesis)
**Status:** Planning. No GitHub activity until account flag clears.

---

## TL;DR — what changed after research

The previous framing — *"Playwright with a chat layer"* — was wrong, and so was *"Playwright shaped for AI agents."*

The right framing, validated by community pain research, is:

> **The testing surface area Tauri structurally cannot match. Apple has not shipped a WKWebView WebDriver, and likely never will. The testing story is Electron's moat against Tauri — and ElectroMCP makes that moat AI-native.**

Tauri wins on bundle size and memory. It loses badly on testing — `tauri-driver` only works on Windows/Linux, macOS testing is third-party hacks against the closed-source WKWebView. Devs migrate Electron→Tauri for perf and immediately ship blind because their test rig has no port. **An MCP-driven Electron testing layer extends Electron's structural advantage in a way Tauri cannot follow.**

Concretely, this roadmap takes us from 39 tools today to ~75 tools across 7 milestones over ~6–8 weeks. The North Star is six features nobody else ships, four of which sit in green-field gaps the entire ecosystem has neglected.

---

## Competitive landscape (validated)

### Direct MCP competitors

| Package | Weekly DLs | Tools | Differentiator | Threat level |
|---|---|---|---|---|
| `electron-mcp-server` (halilural) | **152** | ~40 | "4 security tiers" branding, encrypted screenshots | HIGH — leader |
| `electron-playwright-mcp` (friki) | 34 | small | Renderer-only thin wrapper | LOW |
| `@kanishka-namdeo/electron-mcp-server` | 15 | **44** + **codegen** | Most feature-complete, exports Playwright tests | MEDIUM |
| `@iflow-mcp/electron-mcp-server` | 14 | ~40 | Republish/fork of halilural's | LOW |
| `electromcp` (us) | 0 | 39 | HAR + video + crash hooks + dialog stub + test runner | — |
| `@modelcontextprotocol/server-electron` | — | — | **Does not exist** | OPPORTUNITY (propose contributing) |

`mcp-electron` and `electron-mcp` are squatted/empty namespaces. **Five real competitors, two worth tracking, one (kanishka) ships codegen we don't have.**

### Adjacent tooling (non-MCP)

- **`@wdio/electron-service`** — ~12.5K weekly DLs, MIT, dominant testing tool. Marquee feature: **Vitest-spy mock API** for any main-process module (`browser.electron.mock('dialog', 'showOpenDialog').mockReturnValue(...)`). Built on `tinyspy` + `@vitest/spy`. Their direction: stability work (CDP bridge, fuse handling), zero new feature investment.
- **Playwright `_electron`** — JS/TS only, status "experimental" since 2021. Top issues unresolved for years (#8208 fixtures: 67 thumbs, #10369 attach: 35, #8278 filechooser: 35, #8004 menu: 19, #11100 context menu: 16).
- **`electron-playwright-helpers`** (spaceagetv) — `stubDialog`, `ipcMainInvokeHandler`, `ipcRendererInvoke`. The pattern reference for what a sugar layer should look like.
- **`electron-mocks`** (spaceagetv) — Sinon spies for unit-level dialog/Menu/BrowserWindow.
- **Spectron** — archived Feb 2022. Final version 19.0.0. Direct module proxying (`app.electron.clipboard.readText()`) was a major loss when it died.

### Real-world Electron app testing

- **VS Code:** Playwright + custom Mocha runner in `test/smoke`
- **Slack:** Playwright + `@axe-core/playwright`, hand-rolled tracing for perf
- **Actual Budget:** migrated to Playwright (PR #4674)
- **Discord, Linear, Notion:** undisclosed

### Where each competitor is weak (confirmed via deep dive)

WebdriverIO + electron-service does NOT have:
- ❌ autoUpdater test helpers
- ❌ Deep-link / protocol-handler harness
- ❌ Native crash report capture / minidump collection
- ❌ Performance profiling
- ❌ Visual regression baselines
- ❌ Video recording
- ❌ HAR capture
- ❌ A11y tree snapshot
- ❌ IPC traffic log (only mocking, no live observation)
- ❌ Dialog auto-stub (must explicit-mock every call)
- ❌ AI-agent shape (designed for human dev workflows)
- ❌ `node_modules/.bin/electron` fallback in auto-detect (Forge or builder, period)

Other Electron MCPs do NOT have:
- ❌ Crash hooks (we already win)
- ❌ Dialog stub ordered before action (we already win)
- ❌ HAR + video as live tools (we already win)
- ❌ batch_run planner (we already win)
- ❌ Test runner integration (we already win)
- ❌ Safety-gated main-process eval (we already win)

---

## Pain-point market gaps (community-grounded)

| Gap | Status today | Best existing solution | Demand signal |
|---|---|---|---|
| Auto-update test harness | Devs run MinIO + hand-edit `latest.yml` | None — folklore | electron-builder #3053, electron #6177, "developing against prod" |
| Deep-link harness | `electron-deeplink` only addresses dev-mode registration | None for testing | electron #40173, #44298, no agent-driven primitive exists |
| IPC contract testing | `electron-mock-ipc` (last 2022, rotting) + `electron-playwright-helpers` | spaceagetv's helpers | Spectron #91 unanswered for years |
| Native shell auto-stub | `stubDialog` from `electron-playwright-helpers` only | Tray/Notification have NO story | "test hung waiting on dialog" universal |
| Multi-session introspection | DIY per-partition cookie inspection | None | Slack/Linear/Beeper-class apps blind |
| Performance regression in CI | `contentTracing` + manual ritual | Slack hand-rolls | "the app got slow" reported by users |
| Visual regression for Electron | Playwright `toHaveScreenshot()` | Generic only — no OS-chrome handling | Cross-OS font rendering kills baselines |
| Crash injection + recovery assert | `process.crash()` only | None | electron #30431, #45236, #37862 |

**Every row above is a green field. Six of them have ZERO production-quality tooling.**

---

## Current ElectroMCP surface (39 tools)

| Category | Tools | Strength |
|---|---|---|
| Lifecycle (5) | `app_launch`, `app_connect`, `app_disconnect`, `app_stop`, `app_health` | OK — **`app_launch` requires `executablePath`** (the v1.2.0 footgun) |
| Electron (3) | `electron_ipc_send`, `electron_stub_dialog`, `electron_on_crash` | Thin — IPC is fire-and-forget, only dialog stubbed |
| Visual (4) | `ui_screenshot`, `ui_accessibility_snapshot`, `ui_get_dom`, `ui_observe` | Good — a11y snapshot is an edge |
| Interaction (8) | `ui_click`, `ui_act`, `ui_type`, `ui_fill`, `ui_press`, `ui_hover`, `ui_scroll`, `ui_wait_for`, `ui_get_element` | Solid Playwright passthrough |
| Windows (3) | `window_list`, `window_switch`, `window_get_by_title` | Index-based, no roles |
| Debug (5) | `app_console_logs`, `app_evaluate_renderer`, `app_evaluate_main`, `app_crash_status`, `app_crash_reset` | Good — main-eval gated by env var |
| Tests (4) | `test_run`, `test_run_file`, `test_run_grep`, `test_get_results` | Unique — no other MCP has this |
| Batch / Recording (5) | `batch_run`, `app_record_har`, `app_stop_har`, `app_record_video`, `app_stop_video` | Unique — HAR + video as live tools |

**Strong on:** renderer observability, recording artifacts, crash hooks, test runner.
**Weak on:** Electron-native concerns — main-process sugar, native shells beyond dialog, IPC observability, auto-update, deep links, sessions, perf, visual regression.

---

## Roadmap — 7 milestones, ~75 tools at v2.0

Each milestone is independently shippable. Ranked by impact × ease.

### M0 — Zero-config launch (v1.2.1, 1–2 days)

**Why first:** every user hits ENOENT on first try. WebdriverIO's auto-detect is best-in-class but explicitly skips `node_modules/.bin/electron` + `package.json:main`. We can do that fallback AND match their Forge/builder detection AND give better errors.

- [ ] `app_launch()` with no args → resolution chain:
  1. `appBinaryPath` if explicit
  2. `appEntryPoint` (dev mode): `node_modules/.bin/electron` + args `[entryPoint]`
  3. Auto-detect Forge (look for `@electron-forge/*` deps + `forge.config.{js,ts}` or `package.json#forge`)
  4. Auto-detect electron-builder (`electron-builder` dep + `build` field or `electron-builder.{yml,json}`)
  5. **NEW vs WDIO:** fall back to `node_modules/.bin/electron` + `package.json#main`
- [ ] Per-platform path templates (darwin `out/...app/Contents/MacOS/...`, win32 `.exe`, linux)
- [ ] Structured failure: list every path attempted + reason + suggested compile command
- [ ] Honor existing `executablePath` arg for backwards compat

**Test:** drop ElectroMCP into 5 sample Electron projects (raw + Forge + builder + electron-vite + Quasar) — all should `app_launch()` with no args.

### M1 — Spectron sugar layer (v1.3, 3–5 days)

**Why:** the agent identified this as the biggest open-market gap. Every competitor punts to raw `eval`. Convert the most common main-process operations into one-call tools so AI doesn't have to write JS strings.

- [ ] `electron_clipboard_read` / `electron_clipboard_write`
- [ ] `electron_shell_open_external({ url, stub: bool })` — built-in stub mode prevents CI launching real browser
- [ ] `electron_app_get_path({ name })` — userData, logs, downloads, etc.
- [ ] `electron_app_get_metrics` — getAppMetrics() + getProcessMemoryInfo() per process
- [ ] `electron_main_state` — **structured snapshot:** all BrowserWindows (id/title/url/visible), registered ipcMain handlers, app event log, current Menu tree, Tray instances, app.isReady, locale, theme. **One call returns the whole nervous system.** This is the marquee feature of M1.
- [ ] Drop `ALLOW_MAIN_EVAL=1` gate by default in dev environments (still enforce in CI/packaged via env detection).

### M2 — Native shell auto-stub (v1.4, 5–7 days) — **BIGGEST MOAT**

**Why:** "test hung waiting on a native dialog" is the universal Electron testing complaint. Nobody — not WDIO, not any MCP — has shipped a one-toggle "auto-stub everything" mode. Tray and Notification have *zero* stubbing tools today.

- [ ] `electron_stub_menu({ defaults })` — capture full menu tree, fire `menu_click("File > New")` synthetically, assert items state (enabled/visible/checked)
- [ ] `electron_stub_tray({ defaults })` — capture Tray instances, fire click/right-click events
- [ ] `electron_stub_notification` — intercept `new Notification()` calls, capture title/body/silent/icon, assert payloads
- [ ] `electron_stub_shell({ openExternal: 'capture' | 'noop' })` — prevent CI launching browsers
- [ ] **`app_launch({ stubMode: 'auto' })`** — **the single toggle.** Auto-stubs dialog + menu + tray + notification + shell.openExternal with sane defaults. Removes the entire "did I remember to stub this?" failure mode.
- [ ] All stubs follow Vitest-spy ergonomics: `.calls`, `.lastCall`, `.results`, `mockReturnValue`, `mockReturnValueOnce`. Match WDIO's API surface so devs muscle-memory ports cleanly.

**Differentiation:** WDIO requires per-call manual mock. We ship one toggle. That's the pitch.

### M3 — IPC observability (v1.5, 3–5 days)

**Why:** Spectron #91 went unanswered for years. WDIO mocks IPC handlers but provides no live traffic log. `electron-mock-ipc` is abandoned. We can own this.

- [ ] `electron_ipc_listen({ channels?, since? })` — start recording all `ipcMain.handle` / `ipcRenderer.send` traffic
- [ ] `electron_ipc_traffic({ channel?, since?, limit? })` — return recorded events with timestamps + serialization-boundary diagnostics
- [ ] `electron_ipc_mock({ channel, response | implementation, once? })` — Vitest-style handler mocks
- [ ] `electron_ipc_assert({ channel, calledWith?, calledTimes? })` — pass/fail matcher
- [ ] **`electron_ipc_replay({ traceFile })`** — replay a recorded trace. Lets agents/devs reproduce bugs from prod traces.

### M4 — Auto-update + deep-link harness (v1.6, 7–10 days) — **GREENFIELD MOAT**

**Why:** Two of the three biggest unsolved Electron testing problems. Both completely uncovered by any tool today. Auto-update is famously "developing against the production server." Deep links have no agent-driven primitive.

**Auto-update sub-milestone:**
- [ ] `app_update_server_start({ port?, version, channel?, files? })` — fake update server, serves `latest.yml` (electron-updater) + `RELEASES` (Squirrel.Windows)
- [ ] `app_update_simulate({ scenario })` — `available` | `downloading` | `downloaded` | `corrupt` | `signature_mismatch` | `partial_download` | `rollback`
- [ ] `app_update_assert_called({ url?, headers?, channel?, times? })`
- [ ] `app_squirrel_simulate({ event })` — `firstrun` | `install` | `update` | `uninstall` — relaunches with `--squirrel-*` argv
- [ ] Documentation: "test the install side without a Developer ID cert"

**Deep-link sub-milestone:**
- [ ] `app_deeplink_register({ scheme, dev: true })` — work around `app.setAsDefaultProtocolClient` dev-mode broken-ness on macOS/Linux
- [ ] `app_deeplink_fire({ url })` — inject directly into running process via `app.emit('open-url')` / second-instance event (warm start)
- [ ] `app_deeplink_simulate_cold_start({ url })` — relaunch with argv containing the URL (cold start)
- [ ] `app_deeplink_assert({ scheme, path?, params? })`

**This is "Apple won't ship WKWebView WebDriver, but we make Electron auto-update + deep links bulletproof"-tier.**

### M5 — Performance + visual regression (v2.0, 7–10 days) — **CI MOAT**

**Why:** Slack hand-rolls. Sentry handles post-hoc not CI gating. No baseline service designed for Electron. We can ship the first CI-gating perf + visual layer.

**Performance:**
- [ ] `app_perf_snapshot()` — single call returns: startup time, getAppMetrics() per process, RSS/heap, recent FPS samples
- [ ] `app_perf_trace_start({ scenarios })` / `app_perf_trace_stop()` — wrap `contentTracing` with named scenarios
- [ ] `app_perf_assert({ metric, threshold, tolerance? })` — `expect(startup).toBeUnder(1500)`-style matcher with stable-baseline hashing
- [ ] Trace artifact upload: emit to `.electromcp/traces/<run-id>.json` for diff-on-PR

**Visual regression:**
- [ ] `ui_screenshot_match({ name, mask?, tolerance? })` — auto-mask titlebar/traffic lights / native chrome (the #1 cross-OS noise source)
- [ ] Baseline storage in `.electromcp/baselines/<platform>/<name>.png` (per-OS by default)
- [ ] **Optional Docker-normalized rendering mode** — runs Electron in a container with pinned freetype for cross-platform-stable screenshots. Nobody packages this cleanly today.
- [ ] CI artifact: diff PNG + side-by-side HTML report

### M6 — Multi-session + crash recovery (v2.1, 5–7 days)

**Multi-session:**
- [ ] `app_partitions()` — list named sessions with metadata
- [ ] `partition_snapshot({ name })` — cookies + localStorage + IndexedDB + serviceWorker registrations
- [ ] `partition_assert_isolated({ a, b })` — assert zero key overlap (the Slack-class workspace test)
- [ ] `partition_clear({ name })` — bulk reset

**Crash recovery (consolidate 3 tools into a workflow):**
- [ ] `app_crash_inject({ process: 'main' | 'renderer' | 'gpu' | 'utility' })` — beyond `process.crash()`
- [ ] `app_crash_recovery({ relaunch?: bool })` — single tool returns: last screenshot, last 50 console lines, crash report path, main-process state snapshot, optional `relaunch_token` for resumption. **AI does one round-trip recovery instead of five.**
- [ ] `app_minidump_capture({ symbolicate?: 'sentry' })`

### M7 — Window awareness + bonus (v2.2, 3–5 days)

- [ ] Auto-name windows by `BrowserWindow.title` + role detection (main, settings, devtools, modal). `window_switch('settings')` instead of indexes.
- [ ] `window_relationships()` — parent/child/modal mapping
- [ ] **BrowserView shim** — Playwright doesn't support it (electron #39507). We expose `browserview_list` / `browserview_evaluate` / `browserview_screenshot` via raw CDP. Owns the niche entirely.
- [ ] **Process-name CDP attach** — `app_attach_by_name('Slack')` finds running Electron processes via `ps` + `--remote-debugging-port` heuristic. Killer for "agent debugs my real installed Slack."
- [ ] **Trace-to-Playwright export** — record an MCP session as a runnable Playwright `.spec.ts`. Same idea as kanishka's codegen but better — every tool call becomes a regression test.

---

## Effort + sequencing

| Milestone | Days | Cumulative | Marquee feature |
|---|---|---|---|
| M0 — Zero-config launch | 1–2 | 2 | First-run UX |
| M1 — Spectron sugar | 3–5 | 7 | `electron_main_state` |
| M2 — Native shell auto-stub | 5–7 | 14 | `app_launch({ stubMode: 'auto' })` |
| M3 — IPC observability | 3–5 | 19 | `electron_ipc_listen` |
| M4 — Auto-update + deep links | 7–10 | 29 | `app_update_simulate`, `app_deeplink_fire` |
| M5 — Perf + visual regression | 7–10 | 39 | `app_perf_assert`, Docker-normalized screenshots |
| M6 — Multi-session + crash | 5–7 | 46 | `app_crash_recovery` (one-shot) |
| M7 — Window awareness + bonus | 3–5 | 51 | BrowserView shim, process-name attach |

**~6–8 weeks of focused work to v2.0.** Each milestone ships independently, each one shifts the pitch.

---

## Marketing / pitch evolution

**v1.2.0 (today):** "An Electron · Playwright · MCP server."

**v1.2.1 (M0):** "Drop it in any Electron project. Zero config. It just works."

**v1.4 (M2):** "The only Electron testing tool with one-toggle auto-stub for every native shell. Stop your tests hanging on dialogs you forgot to mock."

**v1.6 (M4):** "Test your auto-updater without publishing a real release. Test your deep links without registering them with the OS. The Electron testing harness Apple won't let Tauri have."

**v2.0 (M5):** "Performance regressions, visual regressions, crash recovery, multi-session isolation — the Electron CI moat. Tauri can match Electron on bundle size. It cannot match this."

**Long pitch (post-v2.0):**
> *Tauri ships smaller. Electron ships testable. Apple has not shipped a WKWebView WebDriver and likely never will — Tauri's macOS testing story is third-party hacks. ElectroMCP makes Electron's testing surface AI-native: auto-update simulation, deep-link harness, native shell auto-stub, IPC observability, perf gating, visual regression, crash recovery, multi-session isolation. The testing story is the moat.*

---

## Strategic / non-engineering moves to bundle in

1. **Propose `@modelcontextprotocol/server-electron`** to the official MCP servers org once v1.4 ships. We'd be the first credible candidate.
2. **awesome-mcp-servers PR** — already pending (issue #5675). Needs Glama listing + score badge once GitHub flag clears.
3. **Migration guide doc:** "From WebdriverIO to ElectroMCP" — every WDIO mock has a 1:1 ElectroMCP equivalent. Lower the switching cost.
4. **"From Spectron to ElectroMCP"** doc — the deprecation orphans are still out there hand-rolling.
5. **Showcase repos:** ship example integrations into 3 popular open-source Electron apps (Actual Budget, Joplin, Mattermost desktop) to prove the auto-detect works.
6. **Sentry / Crashpad partnership angle:** symbolication integration in M6 — natural collaboration with Sentry's existing Electron support.

---

## What we deliberately won't build (yet)

- ❌ **Codegen export** — kanishka has it, traffic is flat (15 wk DLs), low signal it moves the needle. Revisit if data changes.
- ❌ **Python / Java / .NET bindings** — MCP is wire-protocol-language-agnostic. Marketing point only.
- ❌ **Custom test runner** — `test_run` shells out to existing runners. Building our own is undifferentiated and a maintenance black hole.
- ❌ **Sentry replacement** — symbolication via Sentry is fine; building a competing crash service is not the play.

---

## Risks

1. **Scope creep.** 7 milestones is a lot. Discipline: each ships independently, each gets a release, no "we'll bundle these two."
2. **Native shell mocking is hard.** WDIO uses Babel/recast to rewrite live module functions in main. Their implementation is non-trivial (`@vitest/spy` + `tinyspy` adapters). Allocate slack in M2.
3. **Docker-normalized visual regression.** May not be as clean as it sounds. Fallback: ship per-OS baselines first, defer Docker mode.
4. **GitHub account flag.** Until cleared, no releases. The work compiles locally but the audience can't see it. M0–M2 should be fully built and ready to push the moment the flag lifts.

---

## Immediate next actions (while frozen)

1. ✅ Roadmap doc written (this file)
2. [ ] Build M0 locally — auto-resolve `executablePath`. Ship-ready commit, don't push.
3. [ ] Draft v1.2.1 release notes locally.
4. [ ] Stub M1 design notes — sketch `electron_main_state` return shape.
5. [ ] Open a `v2-research/` directory archiving the three agent reports for future reference.

When the flag clears: M0 → tag v1.2.1 → npm publish → README update → start M1.

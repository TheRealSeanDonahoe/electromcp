# ElectroMCP v2.0 — Session Resume Guide

**Last session ended at:** commit `c103952` (handoff doc)
**Current branch:** `main`
**Status:** W1–W5 ✅ shipped. W6/W7/W8/W9 pending.
**GitHub status:** account flagged. Local commits only — DO NOT push.

---

## Step 0 — Verify state (run these first in the new session)

```bash
cd /Users/seandonahoe/dev/ElectronMCP
git log --oneline -8
# Expect: c103952 (handoff) → b49acb3 (W5) → b833628 (W4) → 0961fb3 (W3) → d2d99a4 (W2) → d413ee1 (W1)

git status --short | grep -v "^.M .ijfw\|^?? .ijfw" | head -20
# Should be clean except .ijfw/* session noise

pkill -9 -f "Electron\|deeplink-app\|spike-substrate" 2>/dev/null
# Kill any leftover Electron processes from prior session

npm test 2>&1 | tail -8
# Expect: 45 suites passed, 414 passed, 1 skipped, 8 snapshots passed, build clean
```

If `npm test` doesn't show 414/45/8 — investigate before doing anything else. The handoff is only valid against this baseline.

---

## Critical context (read before dispatching anything)

These files are the source of truth. READ THEM before kicking off W6+:

- `.ijfw/memory/brief.md` — locked product brief (the "what")
- `.ijfw/memory/plan.md` — locked execution plan (the "how" + Wave Table)
- `.planning/V2-ROADMAP.md` — original research synthesis (competitive landscape, moats, gaps)
- `.planning/spike/slack-spike-report.md` — validated Slack data-qa selectors (use these for `recipes-slack`)
- `.planning/spike/substrate-spike.md` — validated Babel/recast technique
- `.planning/HANDOFF.md` — yesterday's overnight run summary

**Architectural decisions locked** (DO NOT change without user approval):
1. Mock substrate: `tinyspy` direct, `@vitest/spy` installed but unused. `s.impl = fn` (assignment, not call).
2. Native shell strategy: prototype-method patching for Tray/Notification (constructor replacement is impossible — getter-only). Menu uses static-method patching at construction sites.
3. CDP session lifecycle: keep alive for emulation/observation duration. Module-cached per-(page,context).
4. Recipe security: readonly default, auth_scope explicit allowlist, PII redaction default, audit log sync-fsync.
5. Auto-stub barrel does NOT survive Playwright's `electronApp.evaluate` (closure issue). Per-installer eval works.
6. Selector strategy for recipes: data-qa first → role+name → CSS → vision opt-in.

---

## What's already shipped (don't redo any of this)

### Source layout (all under `src/`)
- `apparmor.ts` — Ubuntu 24.04 AppArmor handling
- `connection.ts` — multi-instance registry (Map<instanceId, InstanceState>)
- `errors.ts` — ClassifiedError + LaunchResolutionError
- `launch-resolver.ts` — 6-archetype zero-config launch (raw / Forge 7 / Forge 6 / electron-builder / electron-vite / Quasar)
- `linux-ci.ts` — autoXvfb wrapping
- `presets.ts` — strict / balanced / permissive / dev presets
- `codegen/` — recorder.ts + playwright-emitter.ts + mcp-emitter.ts
- `harness/` — update-server.ts (with channel routing + blockmap) + deeplink.ts (warm + cold-start)
- `ipc/` — recorder.ts + mock.ts + replay.ts
- `main-state/` — collector.ts (the marquee tool)
- `mock/` — substrate.ts + spy.ts + registry.ts + index.ts
- `perf/` — snapshot.ts + trace.ts + fps.ts + assert.ts
- `security/` — auth-scope.ts + pii-redact.ts + audit-log.ts + mode.ts + token-leak.ts + index.ts
- `stubs/` — menu.ts + tray.ts + notification.ts + shell.ts + index.ts (with `installAllStubsInMain`)
- `tools/` — every MCP tool registration: lifecycle, electron, interaction, visual, windows, debug, tests, batch, network, environment, codegen, sugar, main-state, ipc-invoke, ipc-observe, perf, update, deeplink, stubs, _format, _middleware
- `visual/` — match.ts + mask.ts + baselines.ts + diff-report.ts + docker.ts

### Test layout (all under `tests/`)
~45 .test.js files covering every tool. Existing fixtures: app, builder-app, click-by-text, deeplink-app, forge-app, forge6-app, quasar-app, raw-dev, vite-app.

### Known wave-boundary cleanup (do in W9 polish)
1. `src/launch-resolver.ts` vite/quasar attempts use `reason: 'NO_BUILDER_CONFIG'` — should be `NO_VITE_CONFIG` / `NO_QUASAR_CONFIG`. Extend `LaunchAttemptReason` union in `src/errors.ts`.
2. Worker-process leak in tests (Jest "failed to exit gracefully" warning) — add `--detectOpenHandles` to find. Cosmetic.
3. `src/tools/electron.ts` line 60 dialog matcher comment vs code mismatch — reword.
4. `main-state/collector.ts` Tray pre-existing-instance gap → swap to T3.2's boot-time registry (5-line additive).

---

## Step 1 — Resume W6 (Recipe template + selector infra)

**Why first:** W7 depends on W6's `createRecipe()` API and the `selectors-tools` validate.ts.

**Status:** Failed in last session (agent ran out of tokens after creating empty dir skeletons; cleaned up). Start fresh.

**Dispatch this agent (copy-paste verbatim into a fresh session):**

> You are `builder-recipe`, executing **W6** — recipe template foundation. Read `.ijfw/memory/brief.md`, `.ijfw/memory/plan.md` (find T7.0 + T7.1), and `.planning/spike/slack-spike-report.md` (data-qa selector strategy). Security primitives are SHIPPED at `src/security/index.ts`.
>
> **T7.0 — Selector capture + version pinning** at `packages/selector-tools/`:
> - `package.json` (private workspace package, depends on `electromcp` peer)
> - `src/capture.ts` — given a connected Electron app, walk the a11y tree at predefined "states", emit `selectors-capture-<version>.json`. Each entry: `{ name, selectors: [{ priority: 'data-qa'|'role-name'|'css', value }], state }`.
> - `src/pin.ts` — diff fresh capture vs pinned, output PR-ready delta.
> - `src/validate.ts` — at recipe load, detect target app version via `app.getVersion()`, load matching `selectors.<version>.json`. Fall back through `^x.y.*` → `^x.*` → throw `SelectorVersionMismatch`.
> - `src/index.ts` — barrel export.
> - Tests at `packages/selector-tools/test/`.
>
> **T7.1 — Recipe template skeleton** at `packages/recipes-template/`:
> - `package.json` (workspace package, depends on `electromcp` + `@electromcp/selector-tools` peers)
> - `src/index.ts` — exports `createRecipe({ appName, appVersion, selectors, scope, mode? })`. Returned object has built-in security:
>   - calls `assertScope` from `src/security/auth-scope.ts` before any data action
>   - calls `redactObject` for return values (unless caller passes `pii: 'allow'`)
>   - calls `audit` for every tool invocation
>   - honors `mode: 'readonly'` default — `requireWrite(toolName)` blocks if not write
>   - loads selectors via `validate.ts` from selector-tools
> - Tests at `packages/recipes-template/test/`.
>
> Modify root `package.json` — add `workspaces: ['packages/*']`. Run `npm install` once for hoisting.
>
> Verify: `npm run build` clean; both new packages' tests pass; existing 414 tests still green.
>
> Don't commit (wave boundary). Return under 600 words: file list, createRecipe API shape, test results.

**After agent returns:** stage `packages/`, root `package.json`, `package-lock.json`. Run `npm test`. If green, commit:
```bash
git add packages/ package.json package-lock.json
git commit -m "W6 — Recipe template + selector capture/pin/validate infrastructure"
```

---

## Step 2 — Dispatch W7 (4 recipe packages, parallel)

**Pre-req:** W6 committed.

**4 agents in parallel.** Each consumes `packages/recipes-template`'s `createRecipe`. Use this prompt template — substitute `{APP}` per agent:

> You are `builder-recipe`, building `@electromcp/recipes-{APP}`. Read `.ijfw/memory/brief.md`, `packages/recipes-template/src/index.ts` for the createRecipe API, and `.planning/spike/slack-spike-report.md` if APP=slack (selectors validated there: `[data-qa="texty_input"]` composer, `[data-qa="texty_send_button"]` send).
>
> **Tools to build:**

Then per app:
- **Slack:** `slack_read_channel({ channel, limit?, since? })`, `slack_send_message({ channel, text, threadTs? })`, `slack_search({ query })`, `slack_react({ messageUrl, emoji })`. Selectors from spike report. Mode 'readonly' for read/search; 'write' for send/react.
- **Discord:** `discord_read_channel({ guild, channel, limit? })`, `discord_send({ channel, text })`, `discord_dm({ user, text })`. Agent should attach to user's running Discord (or build with documented selectors from Discord's react-developed UI — `[class*="channelMention"]`, `[role="textbox"][aria-label*="Message"]`, `[aria-label="Send Message"]`).
- **Notion:** `notion_search({ query })`, `notion_create_page({ parent, title, content })`, `notion_update_db_row({ database, id, properties })`, `notion_export_db({ database, format: 'csv'|'json' })`. Notion ships fewer test attributes — fall back to role+name patterns.
- **Linear:** `linear_triage_inbox()`, `linear_create_issue({ team, title, description, priority? })`, `linear_move_issue({ id, project? | status? })`, `linear_comment({ id, text })`. Linear's UI has stable `data-id` attributes per issue.

> Wrap each tool through `createRecipe`. Tests against a mock fixture (the agent should build a minimal HTML harness that mimics the target app's a11y tree for selector-driven tests; full integration is a manual user step).
>
> Verify: `npm run build` clean; `packages/recipes-{APP}/test/` passes; existing tests still green.
>
> Don't commit. Return file list + tool surface + test counts under 500 words.

**After all 4 return:** stage all `packages/recipes-*/`, run full `npm test`, commit:
```bash
git add packages/recipes-slack/ packages/recipes-discord/ packages/recipes-notion/ packages/recipes-linear/
git commit -m "W7 — Recipe packages: Slack, Discord, Notion, Linear"
```

---

## Step 3 — Dispatch W8 (M6 multi-session + M7 BrowserView)

**3 agents in parallel.**

### Agent A — M6 multi-session
> You are `builder-observer`, executing **M6 — multi-session/partition introspection**. Read `.ijfw/memory/brief.md` and `.ijfw/memory/plan.md` (M6 deferred section).
>
> Tools:
> - `app_partitions({ instanceId? })` — list named sessions. Use `electron.session.fromPartition(name)` enumeration via app.getCookies/storage queries.
> - `partition_snapshot({ name, instanceId? })` — dump cookies + localStorage + IndexedDB + serviceWorker registrations for a partition.
> - `partition_assert_isolated({ a, b, instanceId? })` — assert zero key overlap between two partitions.
> - `partition_clear({ name, instanceId? })` — bulk reset.
>
> Files: `src/partitions/snapshot.ts`, `src/tools/partitions.ts`, `tests/partitions.test.js`. Use `runWithInstance` from `src/tools/_middleware.ts`.
>
> Verify: `npm run build` clean; `npm test -- partitions` passes; 414 baseline still green.
>
> Don't commit. Return under 400 words.

### Agent B — M7 BrowserView shim
> You are `builder-observer`, executing **M7 — BrowserView shim** (Playwright doesn't support BrowserView, electron #39507).
>
> Use raw CDP via `chrome-remote-interface` (already a dep). Tools:
> - `browserview_list({ instanceId? })` — enumerate BrowserView targets via CDP `Target.getTargets`, filter by type.
> - `browserview_evaluate({ id, script, instanceId? })` — attach session to BrowserView target, run evaluate.
> - `browserview_screenshot({ id, instanceId? })` — capture via CDP `Page.captureScreenshot`.
>
> Files: `src/browserview/cdp.ts`, `src/tools/browserview.ts`, `tests/browserview.test.js` (with a fixture that creates a BrowserView).
>
> Verify and don't commit. Return under 400 words.

### Agent C — M7 process-name attach
> You are `builder-foundation`, executing **M7 process-name attach** — `app_attach_by_name({ name })`. Spawn `ps` (mac/linux) / `Get-Process` (Windows) to find Electron processes by app bundle. Look for `--remote-debugging-port=` in argv. If found: connect. If not: structured error pointing user at `open -a "<App>" --args --remote-debugging-port=9222` (mac) or equivalent.
>
> Files: `src/tools/attach-by-name.ts`, `tests/attach-by-name.test.js` (mocked process listing).
>
> Verify and don't commit. Return under 300 words.

**After all 3 return:** stage, full `npm test`, commit:
```bash
git add src/partitions/ src/browserview/ src/tools/partitions.ts src/tools/browserview.ts src/tools/attach-by-name.ts tests/partitions.test.js tests/browserview.test.js tests/attach-by-name.test.js
git commit -m "W8 — Multi-session + BrowserView shim + process-name attach"
```

---

## Step 4 — Dispatch W9 (Audit + release prep)

**Sequential (NOT parallel — release docs depend on each other).**

### Agent A — Wave-boundary cleanup
> Fix the 4 known issues from `.planning/HANDOFF.md` "Known issues" section: (1) `LaunchAttemptReason` union extension for vite/quasar, (2) worker-process leak (--detectOpenHandles audit), (3) electron stub_dialog matcher comment, (4) main-state Tray registry swap to T3.2's boot-time spy. Verify all tests still pass. Return under 300 words.

### Agent B — Cross-AI audit
Run after Agent A returns:
```bash
cat .planning/V2-ROADMAP.md | timeout 120 codex exec "Audit ElectroMCP v2.0 implementation against this roadmap. Concrete gaps only, max 8 bullets. Files exist at /Users/seandonahoe/dev/ElectronMCP."
cat .ijfw/memory/brief.md | timeout 120 gemini --skip-trust -p "Audit ElectroMCP v2.0 against this brief. Surface concrete missing pieces, max 8 bullets."
```
Address surfaced gaps inline.

### Agent C — README + CHANGELOG + migration guides + version bump
> Read `.ijfw/memory/brief.md` and `.planning/V2-ROADMAP.md`. Rewrite `README.md` to v2.0 narrative — pitch is "the testing surface area Tauri structurally cannot match." List all v2.0 features. Write `CHANGELOG.md` v2.0 entry. Write two migration guides: `docs/migration-from-wdio.md` (every WDIO mock has a 1:1 ElectroMCP equivalent) and `docs/migration-from-spectron.md`. Bump `package.json` to `2.0.0`. **DO NOT git tag** (user controls release timing). Return under 500 words.

**Final commit:**
```bash
git add README.md CHANGELOG.md docs/ package.json package-lock.json src/ tests/
git commit -m "W9 — v2.0 release prep: cleanup, audit, README rewrite, migration guides, version bump"

# When user says go (after GitHub flag clears):
git tag v2.0.0-rc.1
git push origin main
git push origin v2.0.0-rc.1
npm publish
```

---

## Failure modes to watch for (hard-won lessons)

1. **Agents running out of tokens at 18-20 tool uses** — happened to T1.10/T1.11 first attempt and W6 first attempt. Mitigation: keep agent prompts under 800 words, have them write code first and tests last so partials are still useful.
2. **Playwright `electronApp.evaluate` doesn't accept barrel imports** — closure references go undefined in main process. Always pass individual installer functions.
3. **tinyspy 3.x API**: `s.impl = fn` (assignment), NOT `s.impl(fn)` (no-op call).
4. **`electron.Tray` / `electron.Notification` constructor replacement is impossible** — getter-only with `configurable: false`. Use prototype-method patching.
5. **Slack/Discord debug port relaunch** — `osascript -e 'quit app "Slack"' && open -a Slack --args --remote-debugging-port=9222`. Verify with `curl http://localhost:9222/json/version`.
6. **Stuck Electron processes between tests** — `pkill -9 -f Electron` between full test runs.
7. **`.ijfw/sessions/*` churn** is noise. Stage with explicit paths (`git add src/ tests/ packages/`), never `git add -A`.

---

## Verification commands

After every wave commit:
```bash
npm run build && npm test 2>&1 | tail -10
# Must show all suites passed, expected count grew

git log --oneline -10
# New commit at top

git status --short | grep -v ".ijfw/" | head -10
# Should be clean (or only .ijfw noise)
```

If anything's red: `pkill -9 -f Electron && sleep 2 && npm test 2>&1 | tail -10`. Stale Electron is the usual culprit.

---

## End state target (when W9 ships)

- 6+ wave commits + handoff + RESUME doc
- 6 archetype zero-config launch
- ~85 MCP tools
- Mock substrate + Vitest-spy ergonomics
- Auto-update sim + deep-link harness + IPC observability + native shell auto-stub + perf gating + visual regression + Docker normalization + multi-session + BrowserView + 4 recipe packages
- Token-leak guarded, audit-logged, readonly-by-default
- README pitching "testing surface area Tauri can't match"
- CHANGELOG + 2 migration guides
- Tagged `v2.0.0-rc.1` (locally; user pushes when ready)
- ~500+ tests across 60+ suites
- Zero v2.1 deferrals

That's the finish line. Everything to get there is in this doc.

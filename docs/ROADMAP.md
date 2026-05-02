# ElectroMCP — Public Roadmap

Engineering plan, not marketing. Updated 2026-05-02.

---

## v2.0 — shipped 2026-05-02 (local-only)

| | |
|---|---|
| Tools | 89 MCP tools across lifecycle, UI, debug, IPC, harness, perf, recipes |
| Recipes | 4 packages — `slack`, `discord`, `notion`, `linear` |
| Tests | 527 passing, full suite green |
| Acceptance | All 6 brief criteria met (parity, moats, spike outcome, recipes, archetypes, security) |
| Status | Held from public publish pending GitHub account flag clear |

See `CHANGELOG.md` for the full W1–W9 task ledger.

---

## v2.1 — next release (~3–4 weeks after flag clears)

### v2.1.A — Pattern adoption

Three architectural wins, all credit to patterns proven in production by a sibling project (same author, same architecture stance).

| Item | What | Why |
|---|---|---|
| CLI mirror | `electromcp <tool>` for the stateless tool subset | Local scripts + cron without an MCP host |
| Prompt library | `examples/prompts/*.md` per recipe | Copy-paste working prompts; reduce time-to-first-success |
| Verify scripts | `examples/verify/*.sh` | Smoke-tests users can run before filing a bug |

Stateless-only CLI subset for v2.1. Daemon mode deferred to v2.2.

### v2.1.B — Recipe deepening

Each existing recipe grows from ~4 tools to ~14.

| Recipe | New tools |
|---|---|
| `recipes-slack` | user invite, bulk-invite, role assign, remove, status, DND, channel admin, usergroups, deeper search |
| `recipes-discord` | invite create/revoke, role mgmt, kick/ban/timeout, channel admin, audit log, search |
| `recipes-notion` | workspace/page/database listing, query+filter, sharing, page CRUD depth |
| `recipes-linear` | teams/projects/cycles, assign/priority/estimate, filtered search, linking, deadlines |

### v2.1.C — TradingView recipe

New `@electromcp/recipes-tradingview` — fresh-built ~10–12 tools. Light recipe in the v2.1 lineup; first non-collab-tool target.

---

## v2.2 — flagship dev recipes + Spotify gate (~8 weeks after flag)

| Recipe | Notes |
|---|---|
| `recipes-vscode` | ~12 tools; the flagship dev recipe |
| `recipes-cursor` | Port from VSCode (Electron-shaped, similar selectors) |
| `recipes-github-desktop` | |
| Spotify spike | CEF/CDP feasibility — go/no-go gate before recipe build |

CLI daemon mode lands in v2.2.

---

## v2.3 — community-contribution proving ground

Targets selected for low porting cost and active user demand.

- `recipes-mattermost` — Slack-shaped, easy port
- `recipes-postman`, `recipes-insomnia`
- `recipes-obsidian`, `recipes-logseq`
- `recipes-signal-desktop` — read-only first

Goal: prove the contribution model. If non-core maintainers ship 2+ of these, monorepo split decision triggers.

---

## v2.4+ — exploratory

- `recipes-1password`, `recipes-bitwarden-desktop` — extreme PII care, scoped vault access only
- `recipes-hyper`, `recipes-tabby` — terminal automation
- `recipes-element`, `recipes-beeper`

---

## Architectural decisions locked

| Decision | Choice |
|---|---|
| Recipe packaging | Per-app: one recipe = one npm package, no bundles |
| Repo layout | Monorepo through v2.3 minimum |
| Monorepo split trigger | Non-core maintainer ships weekly **AND** recipe >10 tools **AND** diverged release cadence |
| CLI scope (v2.1) | Stateless tools only; daemon mode → v2.2 |
| Multi-workspace pattern | `workspace?` arg on every recipe tool, `*_list_workspaces` per recipe |
| Rate limiting | Per-tool token-bucket in `recipes-template` |

---

## Documented limitations (lifted from README, tracked for fix)

- **IPC observability partial** — renderer→main only when `ipcMain.on` is registered for the channel; main→renderer `webContents.send` is unobserved in v2.0.
- **Update blockmap not real wire format** — fake update server emits JSON description of block hashes, not `.blockmap` binary. Sufficient for testing event handlers; not a full blockmap fuzzer.
- **`app_deeplink_assert` warm-start needs fixture cooperation** — reads from `globalThis.__deeplink__.events`; requires instrumentation snippet at boot. Cold-start path is turnkey.
- **`app_screenshot_match_docker` doesn't run Electron in Docker** — screenshots an HTTP URL inside a pinned Playwright Chromium container; does not exercise main-process or native-shell behavior.
- **`partition_snapshot` partial** — partitions not bound to an open BrowserWindow are invisible (no public partition-enum API); IndexedDB returns aggregate usage only; serviceWorkers `[]` on Electron <28.
- **BrowserView test parallel-mode flake** — passes reliably under `--runInBand`. Tracked.

---

## Held / blocked

- **Public release** — blocked by GitHub account flag. v2.0 is fully ship-ready locally; npm publish triggers when the flag clears.
- **1000-weekly-DLs success metric clock** — paused per brief. Re-baselines from the day public release happens.

---

## Trademark posture

Verdicts based on each vendor's own published brand pages. Re-checked before any rename decision.

- **Slack — YELLOW.** The brand center directs non-standard uses (open-source tools, npm packages) to `feedback@slack.com` for permission. No outright prohibition on `@electromcp/recipes-slack`-style descriptive package names, but no explicit allowance either. Action before public release: send a one-paragraph notice to `feedback@slack.com` describing the package and intent (local-only attach to user's installed Slack, no API key handling, no logo use). Treat any objection as a rename trigger.
- **Discord — YELLOW** (closer to red than the others). The branding guidelines prohibit incorporating Discord marks "into the name of a Discord server, or your brand, company or organization name, URL or domain name, event, product name (including any bots developed for the Discord platform), logo, social media account, or trademark." The package name `@electromcp/recipes-discord` is descriptive (recipes for Discord) rather than brand-identity, so there's a defensible reading, but the language is broad. Action before public release: confirm the package description does not imply endorsement, do not use the Discord logo or wordmark in the README, prefer phrasing like "for Discord" over "Discord-branded." Watch for a takedown notice; have rename-to-`recipes-chat-discord-compatible` ready as a fallback.
- **Notion — UNVERIFIED.** `https://www.notion.com/help/branding` returned 404 at audit time (2026-05-02). The redirect from `notion.so/help/branding` resolved but the destination 404'd. Action before public release: manually visit the Notion brand/press page (likely under `notion.com/about` or `notion.com/press`), or email `support@makenotion.com`. Until verified, treat as YELLOW — same playbook as Slack.
- **Linear — YELLOW.** Brand guidelines address graphics/logos (do not use as part of your own product/business/service name) but do not explicitly cover the word "Linear" in npm package names. The page directs questions to `hello@linear.app`. Action before public release: brief courtesy email; package name is `@electromcp/recipes-linear`, descriptive, no logo use, no implied endorsement. Linear has historically been friendly to integrations.

**Posture summary:** none of the four are GREEN. None are RED. All four are some flavor of YELLOW with a clear remediation path. Plan for a one-week courtesy-email window before public ship to surface objections cheaply. Have rename templates ready in case any vendor pushes back.

---

## Out-of-scope (not happening, by design)

- Hosted SaaS / cloud automation runner
- Custom test runner (we wrap existing)
- Replacing computer-use for non-Electron / native apps
- Sentry-class crash service (we integrate, don't replace)

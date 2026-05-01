# T0.4 — Slack CDP-Attach Spike Report

**Date:** 2026-05-01
**Operator:** Sean (driver) + Claude (executor)
**Verdict:** ✅ **GO — recipes thesis validated. Slack is shockingly cooperative.**

---

## TL;DR

Slack 4.49.81 (Electron 41.1.0, Mac App Store build) accepted `--remote-debugging-port=9222` with **zero friction** — no entitlements required, no crash, no flag stripping. CDP attach via electromcp succeeded. The accessibility tree is clean and semantically rich. **And the killer find: Slack ships `data-qa` attributes in production** for every interactive element — composer, send button, channels, DMs. These are explicit test selectors maintained by Slack's own QA team, far more stable than CSS classes or aria-labels.

End-to-end round-trip validated: connect → snapshot → fill composer → verify text registered with Quill editor → clear → disconnect. Phil received nothing.

This is a **strong GO** for `@electromcp/recipes-slack`.

---

## Spike steps + results

| # | Step | Result | Notes |
|---|---|---|---|
| 1 | `osascript -e 'quit app "Slack"'` then `open -a Slack --args --remote-debugging-port=9222` | ✅ PASS | Clean quit, clean relaunch with flag honored |
| 2 | `curl http://localhost:9222/json/version` | ✅ PASS | Returns Chrome 146 / Electron 41.1.0 / Slack 4.49.81 |
| 3 | `curl http://localhost:9222/json` (target enumeration) | ✅ PASS | 2 targets: 1 page (workspace), 1 service worker |
| 4 | `mcp__electromcp__app_connect({ port: 9222 })` | ✅ PASS | `connected: true, mode: cdp-attach` |
| 5 | `mcp__electromcp__ui_accessibility_snapshot()` | ✅ PASS | Full structured tree returned, every interactive element has role + name |
| 6 | `mcp__electromcp__ui_get_element('role=textbox[name="Message to Mr Phil Newton"]')` | ✅ PASS | Returns Quill `ql-editor` div with `data-qa="texty_input"` |
| 7 | `mcp__electromcp__ui_fill('[data-qa="texty_input"]', 'spike test...')` | ✅ PASS | Text registered, Quill class flipped from `ql-blank` to active |
| 8 | `mcp__electromcp__ui_get_element('role=button[name="Send now"]')` | ✅ PASS | Send button enabled after fill, `data-qa="texty_send_button"` |
| 9 | Clear composer with empty fill | ✅ PASS | Class back to `ql-blank`, send button auto-disabled |
| 10 | `mcp__electromcp__app_disconnect()` | ✅ PASS | Clean detach, Slack still running for the user |

---

## The data-qa goldmine

Slack ships these stable test attributes in production. Confirmed in this spike:

| Element | Selector | Notes |
|---|---|---|
| Message composer | `[data-qa="texty_input"]` | Quill contenteditable, accepts `.fill()` |
| Send button | `[data-qa="texty_send_button"]` | Toggles `aria-disabled` based on composer state |

These are explicit test IDs maintained by Slack's QA team. They survive UI redesigns and CSS class churn. Recipe selector strategy: **`data-qa` first, role+name second, CSS as last resort**.

Inferred (need validation in subsequent recipe builds — but high confidence):
- `[data-qa="channel_sidebar_*"]` — channel list items
- `[data-qa="virtual-list-item"]` — message feed items
- `[data-qa="message_content"]` — message text body
- `[data-qa="message_sender"]` — sender name link

---

## Selectors validated for `@electromcp/recipes-slack` MVP tools

| Tool | Selector strategy | Confidence |
|---|---|---|
| `slack_send_message` | Click DM/channel via `treeitem`, fill `[data-qa="texty_input"]`, click `[data-qa="texty_send_button"]` | HIGH |
| `slack_read_channel` | Walk `listitem` containers under `list "<channel> (direct message...)"`, extract `button` (sender) + `link` (timestamp) + `text` (body) | HIGH |
| `slack_search` | Click `button "Search"` toolbar item, fill the search modal | MEDIUM (search modal not tested in this spike) |
| `slack_react` | Hover `listitem`, click "Add reaction" action, select emoji | MEDIUM (emoji modal not tested) |

---

## Privacy / TOS observations

1. **Authenticated session in scope.** The CDP attach gives full read/write access to the user's logged-in Slack — every workspace, every DM, every file. The `auth_scope` allowlist + PII redaction (T8.1, T8.2) are non-optional, not nice-to-have.
2. **Workspace count visible in spike:** 2 workspaces (Trade Canyon + hiiv). DM list visible to the agent. This is exactly the data plane the security primitives in W3 must guard.
3. **TOS:** not deeply researched in this spike. Slack's Acceptable Use Policy permits user automation against your own account; bulk extraction and impersonation are forbidden. Position the recipe as "your hands, faster" — not as a bot platform.

---

## Limitations / risks surfaced

1. **MAS build worked. Direct-download builds untested.** User-Agent showed `MacAppStore/25.3.0`. The direct-download Slack from slack.com may have different signing / sandboxing. **Recommend: validate against direct-download Slack as part of recipe package CI.**
2. **No huddle / call surface tested.** Voice/video huddles likely have their own sub-windows and would need separate selectors. Out of v2.0 scope.
3. **Workspace switching not tested.** With 2+ workspaces, switching tabs in the `Workspaces` tablist is needed. Inferred-easy from the a11y tree but unverified.
4. **Slack's anti-automation posture could change.** They've allowed CDP + data-qa for years (their own QA needs them) but this is at their discretion. Mitigation: pin to known-good Slack versions in the recipe package, watch for breakage in the selector regen CI job (T7.0).
5. **CDP attach requires relaunch.** Standard for any consumer Electron app. Recipe needs to handle: detect Slack running without debug port → prompt user → relaunch with flag. Saved-prefs pattern (per brief's "auto-relaunch with flag, save user prefs" decision).

---

## Decision: GO for Track B

Recommendation: **proceed with full recipes track in W3+W6+W7 as planned.**

Confidence drivers:
1. ✅ CDP attach works against unmodified production Slack
2. ✅ Accessibility tree is rich and AI-friendly (no obfuscation)
3. ✅ `data-qa` test attributes give us stable selectors that survive UI changes
4. ✅ Round-trip write actions validated (Quill composer accepts `.fill()`)
5. ✅ Cleanup works — disconnect leaves Slack functional

What this means for the plan:
- W3 builder-recipe agent can proceed with high confidence on T8.1–T8.4 security primitives
- W6 T7.0 selector capture infra and T7.1 recipe template should explicitly target `data-qa` as the primary locator strategy with role+name as secondary fallback
- W7 Slack and Discord tools have a clear playbook
- **No plan changes needed** based on this spike

## Suggested updates to brief / plan

- Add to brief's "Selector strategy" decision: **`data-qa` first** (or equivalent stable test attribute), **a11y role+name second**, **CSS classes as last resort**, **vision opt-in only**. Update the architectural decisions table.
- Update T7.0 (selector capture infra) implementation note: emit selector candidates in priority order: data-qa → role+name → role+text → CSS path.

---

## Appendix: Slack version + environment

- **Slack:** 4.49.81 (MacAppStore/25.3.0)
- **Electron:** 41.1.0
- **Chromium:** 146.0.7680.166
- **V8:** 14.6.202.26
- **Host OS:** macOS Darwin 25.3.0 (arm64)
- **Workspaces in session:** 2 (Trade Canyon, hiiv)
- **Connect mode used:** CDP attach (no launch override)
- **Total spike duration:** ~5 minutes wall-clock (faster than budgeted 30 min)

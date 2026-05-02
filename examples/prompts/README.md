# ElectroMCP Prompt Cookbook

Paste-and-go prompts for the most common ElectroMCP workflows. Each file lists the tools it uses and what the AI will do.

## Audiences

- **Devs** — building / testing your own Electron app. See [`dev/`](./dev/).
- **Power users** — driving apps you didn't write (Slack, Discord, Notion, Linear, VS Code, Cursor). See [`power-user/`](./power-user/).
- **Community ops** — running cohorts, programs, communities. See [`community-ops/`](./community-ops/).

Plus: per-recipe prompts in each `packages/recipes-*/examples/prompts/` directory.

## How to use

1. Open the prompt file
2. Skim "What it does" so you know what's about to happen
3. Copy the block under "The prompt" into your AI client (Claude Desktop, Claude Code, Cursor, Codex, Gemini, Copilot)
4. Replace placeholders (`acme`, `cohort.csv`, `#general`, etc.) with your real values
5. Send it

That's it. The AI handles the tool calls.

## Index

### Dev (5)
- [01 — Debug IPC: trace what crossed the bridge](./dev/01-debug-ipc.md)
- [02 — Snapshot main-process state in one call](./dev/02-snapshot-app-state.md)
- [03 — Stub every native dialog so tests stop hanging](./dev/03-stub-all-dialogs.md)
- [04 — Perf regression check after a commit](./dev/04-perf-regression-check.md)
- [05 — Per-OS visual regression screenshots](./dev/05-visual-regression-screenshot.md)

### Power user (5)
- [01 — Drive my already-running Slack / Discord / Cursor](./power-user/01-attach-running-app.md)
- [02 — Multi-window orchestration across two apps](./power-user/02-multi-window-orchestration.md)
- [03 — Bulk screenshot every screen](./power-user/03-bulk-screenshot-flow.md)
- [04 — Replay a bug from a recorded IPC log](./power-user/04-replay-bug-from-log.md)
- [05 — Fire a deep link and assert routing](./power-user/05-deep-link-test.md)

### Community ops (5)
- [01 — Bulk-invite a cohort with welcome DMs](./community-ops/01-bulk-invite-cohort.md)
- [02 — Cross-platform announcement (Slack + Discord)](./community-ops/02-cross-platform-announce.md)
- [03 — Triage #support and file Linear tickets](./community-ops/03-triage-support-channel.md)
- [04 — Onboarding checklist (Notion + Slack + welcome)](./community-ops/04-onboarding-checklist.md)
- [05 — Weekly community digest](./community-ops/05-weekly-digest.md)

### Per-recipe
- Slack: [bulk invite](../../packages/recipes-slack/examples/prompts/01-bulk-invite.md) · [thread summary](../../packages/recipes-slack/examples/prompts/02-thread-summary.md) · [status broadcast](../../packages/recipes-slack/examples/prompts/03-status-broadcast.md)
- Discord: [server discovery](../../packages/recipes-discord/examples/prompts/01-server-discovery.md) · [role onboarding](../../packages/recipes-discord/examples/prompts/02-role-onboarding.md) · [moderation sweep](../../packages/recipes-discord/examples/prompts/03-moderation-sweep.md)
- Notion: [page template fill](../../packages/recipes-notion/examples/prompts/01-page-template-fill.md) · [database export](../../packages/recipes-notion/examples/prompts/02-database-export.md) · [roster update](../../packages/recipes-notion/examples/prompts/03-roster-update.md)
- Linear: [issue from bug report](../../packages/recipes-linear/examples/prompts/01-issue-from-bug-report.md) · [cycle planning](../../packages/recipes-linear/examples/prompts/02-cycle-planning.md) · [inbox zero](../../packages/recipes-linear/examples/prompts/03-inbox-zero.md)

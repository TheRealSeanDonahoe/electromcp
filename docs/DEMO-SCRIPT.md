# ElectroMCP 60-Second Demo Script

This is the script for the README hero GIF/MP4. Record once, embed everywhere.

## Setup

- Slack desktop app running and logged in (any workspace)
- Claude Desktop with ElectroMCP installed and `.mcp.json` configured
- A small Electron sample app at `tests/fixtures/app/` (already in repo) for the dev-flow segment
- Screen at 1920x1080, only Claude Desktop + Slack visible
- Record at 30fps, mp4 first then convert to gif for README embed

> **Tool availability note:** `app_vision_read` ships in v1.0 (Track 3 of the launch-polish plan). `slack_bulk_invite` is v1.1+ work — for a v1.0 recording, the community-ops segment uses `slack_send_message` looped over rows of the CSV (the AI handles the loop). When v1.1 lands, swap the prompt for the bulk-invite version shown at the bottom of this file.

## Timing target: 60 seconds total

### 0-15s — Hook (the magic moment)

**On screen:** Claude Desktop full-window. Type:
```
Find my running Slack via app_attach_by_name { name: "Slack" }, then list every workspace I'm in.
```

Hit enter. Watch Claude:
1. Call `app_attach_by_name` (visible in tool-use indicator)
2. Call `slack_list_workspaces`
3. Return: "You're in 3 Slack workspaces: acme, side-project, opensource-lounge."

**Audio/caption:** "ElectroMCP attaches to your already-running apps over CDP. No code changes, no API tokens."

### 15-30s — The dev story

**Cut to:** A second Claude window. Type:
```
Launch the test app at tests/fixtures/app via app_launch { stubMode: 'auto' }, then call app_vision_read to tell me what's on screen.
```

Watch Claude:
1. `app_launch` — Electron window pops up
2. `app_vision_read` — single tool call returns summary + screenshot + a11y
3. Return: "App is showing a login form with Email and Password fields, Sign In button..."

**Audio/caption:** "One install. 93 tools. The full nervous system of any Electron app — main process, IPC, windows, menus — readable in one call."

### 30-50s — The community ops moment

**Cut back to:** Slack workspace visible alongside Claude. Type (v1.0-safe version using `slack_send_message`):
```
Read cohort.csv from my Desktop. For each row, send the email a welcome DM in acme Slack with the message "Welcome to the cohort — standups Mondays 10am ET. Reply 👋 to confirm."
```

Watch Slack: DMs land in real time. Audit log entries scroll briefly in a small overlay window at `~/.electromcp/audit.log`.

**Audio/caption:** "Welcome a whole cohort. Receipts in `~/.electromcp/audit.log`. The thing you do every Monday — done in 60 seconds."

### 50-60s — Close

**On screen:** ElectroMCP repo URL + install command:
```
claude mcp add electromcp -- npx electromcp
```

**Audio/caption:** "Drive any Electron app from your AI. One install. ElectroMCP."

## Recording prompts (paste directly)

For convenience, here are the three prompts in copyable form:

### Prompt 1 (hook)
> Find my running Slack via app_attach_by_name { name: "Slack" }, then list every workspace I'm in.

### Prompt 2 (dev)
> Launch the test app at tests/fixtures/app via app_launch { stubMode: 'auto' }, then call app_vision_read to tell me what's on screen.

### Prompt 3 (community ops — v1.0 using slack_send_message)
> Read cohort.csv from my Desktop. For each row, send the email a welcome DM in acme Slack with the message "Welcome to the cohort — standups Mondays 10am ET. Reply 👋 to confirm."

### Prompt 3 (v1.1+ replacement once `slack_bulk_invite` ships)
> Read cohort.csv from my Desktop. For each row, invite the email to acme Slack and send them a welcome DM.

## Post-production

- Trim dead air between tool calls (Claude's thinking time)
- Add captions for each segment using ScreenFlow / Final Cut / iMovie
- Export as both `assets/demo-60s.mp4` (for landing pages) and `assets/demo-60s.gif` (for README inline)
- Compress GIF to <8MB for GitHub README embed

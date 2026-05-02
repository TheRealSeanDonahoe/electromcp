# Bulk-invite a cohort to Slack with welcome DMs

**For:** program operators, community managers, course creators
**Apps used:** Slack
**Tools used:** `app_attach_by_name`, `slack_bulk_invite` (v1.1+), `slack_send_message`, `slack_send_welcome_dm` (v1.1+)

## The prompt

> Attach to Slack via `app_attach_by_name { name: "Slack" }`. Read `~/Desktop/cohort-2026-q2.csv` — it has columns `email,name,channel`. For each row, after `slack_bulk_invite` (v1.1+) ships, invite `email` to my `acme` workspace, add them to the channel listed in their row, then call `slack_send_welcome_dm` (v1.1+) with: "Hi {name}, welcome to the cohort. Standups are Mondays at 10am ET. Reply 👋 to confirm you got this." Until those v1.1+ tools land, fall back to the v1.0 path: use `slack_send_message` to DM each `email` with the welcome text and post a single `#general` message listing every new member by name. Skip anyone already in the workspace. End with a summary table: invited / already-member / failed.

## What it does

Single prompt → 50 cohort members onboarded with welcome DMs. The audit log at `~/.electromcp/audit.log` records every action for compliance. Today (v1.0) you do DMs only; once v1.1+ ships the bulk-invite tool, the same prompt becomes a one-call workspace add.

## Variations

- Swap Slack for Discord (`discord_send`) and Discord servers
- Chain into `notion_create_page` to write the new members into your roster database
- Run weekly via `/loop` so every Monday's signups land automatically

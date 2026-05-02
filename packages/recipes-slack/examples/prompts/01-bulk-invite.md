# Slack bulk invite a cohort

**For:** Slack workspace owners onboarding a cohort
**Apps used:** Slack
**Tools used:** `app_attach_by_name`, `slack_bulk_invite` (v1.1+), `slack_send_message`

## The prompt

> Attach to Slack via `app_attach_by_name { name: "Slack" }`. Read `~/Desktop/cohort.csv` (columns `email,name,channels`). After `slack_bulk_invite` (v1.1+) ships, call `slack_bulk_invite { workspace: "acme", csvPath: "~/Desktop/cohort.csv", mode: "write" }` and for each successfully added member, call `slack_send_message { workspace: "acme", channel: "@<email>", text: "Hi <name>, welcome to acme. Pinned posts in #onboarding will get you running.", mode: "write" }`. Until v1.1+, do this manually one row at a time using only `slack_send_message` to send the welcome DMs and ask me to invite each member through the Slack admin UI. Either way, end with a tally: invited / already-member / DM-sent / failed.

## What it does

Adds N members to a Slack workspace and sends each a personalized welcome DM. Once v1.1+ ships the bulk-invite tool, the whole flow runs in one prompt; the v1.0 path covers DMs only.

## Variations

- Add `slack_react { emoji: "wave" }` on the welcome DM so the user sees an immediate response
- Pipe the failure list into a Notion DB row via `notion_update_db_row` for retry tracking
- Default to `mode: "readonly"` for a dry-run summary first; flip to `write` after review

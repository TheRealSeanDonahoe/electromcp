# Post the same announcement to Slack + Discord

**For:** community managers running both a Slack workspace and a Discord server
**Apps used:** Slack + Discord
**Tools used:** `app_attach_by_name`, `slack_send_message`, `discord_send`

## The prompt

> Attach to Slack via `app_attach_by_name { name: "Slack" }` and Discord via `app_attach_by_name { name: "Discord" }`. I'll paste the announcement text below. Post it to the `acme` Slack workspace's `#announcements` channel via `slack_send_message { workspace: "acme", channel: "#announcements", text }`. Then post the same text to my Discord `acme-community` server's `#announcements` channel via `discord_send { server: "acme-community", channel: "#announcements", text }`. Confirm both posts landed by reading back the message ID and timestamp from each. If either fails, tell me which platform and the error — do not retry without my OK.
>
> Announcement: <paste your announcement here>

## What it does

One paragraph in, identical announcement out across two platforms with success receipts. Both calls go through the recipe template's PII redaction + audit log, and both default to readonly until you set `mode: 'write'` on each call.

## Variations

- Add a Notion page (`notion_create_page`) to archive announcements with a date stamp
- Pre-flight by reading channel topics with `slack_read_channel` to confirm you're posting to the right thread
- Schedule via `/loop` for recurring weekly digests

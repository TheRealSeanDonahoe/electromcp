# Discover Discord server structure

**For:** new mods / community managers handed an existing Discord server
**Apps used:** Discord
**Tools used:** `app_attach_by_name`, `discord_read_channel`, `ui_accessibility_snapshot`

## The prompt

> Attach to Discord via `app_attach_by_name { name: "Discord" }`. Use `ui_accessibility_snapshot` to enumerate every server in the left rail. For my `acme-community` server, list every channel grouped by category (Text / Voice / Forum) by snapshotting the channel list. For each text channel, call `discord_read_channel { server: "acme-community", channel, limit: 5 }` and report: last activity timestamp, message volume in the last 24h, top 3 active members. Flag any channel with zero activity in the last 30 days as candidate for archiving. End with a markdown overview I can save: server name, total channels by category, dead channels list, top contributors across the server.

## What it does

Reverse-engineers the structure and pulse of a Discord server you didn't set up. Useful for new mods, audits, or "what's actually alive here" questions before redesigning categories.

## Variations

- Save the overview as a Notion page via `notion_create_page` for the team's reference
- Add `app_screenshot` of the channel list for a visual snapshot in the report
- Filter by category (just Text channels, just Forum channels) to scope the audit

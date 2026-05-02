# Discord moderation sweep

**For:** Discord mods doing a daily / weekly cleanup
**Apps used:** Discord
**Tools used:** `app_attach_by_name`, `discord_read_channel`, `discord_dm`, `discord_delete_message` (v1.1+)

## The prompt

> Attach to Discord via `app_attach_by_name { name: "Discord" }`. For my `acme-community` server, read the last 200 messages from `#general`, `#help`, and `#feedback` via `discord_read_channel`. Flag any message that: contains a discord.gg invite to another server, has more than 3 link-only posts from the same user in 24h, or matches a basic spam pattern (all caps + many emojis + link). For each flagged message, show me: author, channel, timestamp, message text, why-flagged. Wait for my OK per message before deleting via `discord_delete_message` (v1.1+, mode: "write"). For warned-but-not-deleted users, send a DM via `discord_dm { username, text: "Heads up — your message in #<channel> tripped our spam filter (<reason>). Please review the rules in #welcome.", mode: "write" }`.

## What it does

Reads three channels, classifies messages against a small spam ruleset, and walks you through delete/warn decisions one message at a time. The actual delete tool ships v1.1+ — until then the prompt produces the flagged list as a hand-off for manual moderation.

## Variations

- Tighten/loosen the rules (link count thresholds, additional patterns) per channel
- Auto-delete (no confirmation) only for clearest cases (cross-server invites)
- Log every action to a moderation Notion DB for transparency

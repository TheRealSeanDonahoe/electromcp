# Onboard new Discord members with roles + welcome DM

**For:** Discord mods running a structured intro flow
**Apps used:** Discord
**Tools used:** `app_attach_by_name`, `discord_dm`, `discord_send`, `discord_assign_role` (v1.1+)

## The prompt

> Attach to Discord via `app_attach_by_name { name: "Discord" }`. Read `~/Desktop/new-discord-members.csv` (columns `username,email,track`). For each row, after `discord_assign_role` (v1.1+) ships, assign the `cohort-2026q2` role and the `track:<track>` role on the `acme-community` server. Send a welcome DM via `discord_dm { server: "acme-community", username, text: "Welcome to acme. Your track is <track> — start with the pinned post in #onboarding. Standups are Mondays 10am ET.", mode: "write" }`. Post one consolidated welcome to `#general` via `discord_send { server: "acme-community", channel: "#general", text: "👋 Welcome <list of usernames> — say hi!", mode: "write" }`. Until v1.1+ lands the role tool, do everything except the role assignment and tell me which roles I still need to add manually.

## What it does

Onboards N Discord members with roles + DMs + a public welcome in one prompt. The v1.0 path covers DMs and the public welcome; once v1.1+ ships, role assignment becomes part of the same flow.

## Variations

- Skip the public welcome if your server is large enough that public mentions are noise
- Pair with `notion_update_db_row` to log new members to a roster
- Send a follow-up DM 7 days later via `/loop` to check engagement

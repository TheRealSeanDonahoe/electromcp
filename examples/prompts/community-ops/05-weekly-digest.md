# Summarize community activity for the week

**For:** community managers writing a Friday digest for stakeholders
**Apps used:** Slack + Discord + Linear + Notion
**Tools used:** `app_attach_by_name`, `slack_read_channel`, `slack_search`, `discord_read_channel`, `linear_triage_inbox`, `notion_create_page`

## The prompt

> Attach to Slack, Discord, Linear, and Notion via `app_attach_by_name`. For the past 7 days, gather: top 5 Slack threads from `acme`'s `#general` and `#wins` (use `slack_read_channel` then rank by reaction count); top 5 Discord threads from `acme-community`'s `#general` (`discord_read_channel`); every Linear issue closed this week tagged `from-support` (`linear_triage_inbox` filter); any new members added to the Roster Notion database. Compose a single markdown digest titled "Acme Community — Week of <Monday date>" with sections: Highlights, Issues Resolved, New Members, Conversations Worth Reading. Save it as a new page in the "Weekly Digests" Notion DB via `notion_create_page`. Reply with a link to the new page and a 3-line preview I can paste into Slack.

## What it does

Aggregates a week of community activity from 4 platforms into one durable Notion page + a Slack-ready preview. Recipe-side PII redaction scrubs emails / phone numbers from the digest before it lands.

## Variations

- Schedule via `/loop weekly` for automated Friday morning generation
- Add screenshots of the top 3 threads via `ui_screenshot` for visual richness
- Cross-post the preview to Discord too (`discord_send`) for community visibility

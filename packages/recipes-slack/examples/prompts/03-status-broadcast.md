# Broadcast a status update to multiple Slack workspaces

**For:** anyone with the same announcement to make in 3+ Slack workspaces
**Apps used:** Slack
**Tools used:** `app_attach_by_name`, `slack_send_message`

## The prompt

> Attach to Slack via `app_attach_by_name { name: "Slack" }`. I'm broadcasting this status: "Heads up — I'll be off Friday for a conference. Slow on DMs. For urgent stuff page @oncall in #ops." Send it via `slack_send_message { workspace, channel: "#general", text, mode: "write" }` to each of these workspaces and channels: `acme/#general`, `acme/#team`, `side-project/#general`, `opensource-lounge/#maintainers`. Confirm each post by reading back the message permalink. If any post fails (rate limit, scope error, channel not found) tell me which one and stop — do not retry without my OK.

## What it does

Posts the same status update to 4 channels across 3 Slack workspaces in one shot, with permalink receipts. Audit log captures every send so you have a record for compliance.

## Variations

- Use `slack_react { emoji: "calendar" }` to also pin the status to a recurring "team status" message in each channel
- Pair with `discord_send` to cross-post to your Discord communities at the same time
- Schedule via `/loop weekly` for a recurring "weekly office hours" announcement

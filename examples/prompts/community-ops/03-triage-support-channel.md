# Read #support and file Linear tickets for bugs

**For:** community ops or eng triage running an open support channel
**Apps used:** Slack + Linear
**Tools used:** `app_attach_by_name`, `slack_read_channel`, `slack_react`, `linear_create_issue`, `linear_triage_inbox`

## The prompt

> Attach to Slack via `app_attach_by_name { name: "Slack" }` and Linear via `app_attach_by_name { name: "Linear" }`. Read the last 100 messages from `acme` workspace's `#support` channel via `slack_read_channel { workspace: "acme", channel: "#support", limit: 100 }`. Classify each message: bug / feature-request / question / noise. For every bug, file a Linear issue via `linear_create_issue { team: "Eng", title: <first 80 chars of message>, description: <full message + permalink>, priority: "Medium", labels: ["from-support"] }`. After filing, react to the original Slack message with `slack_react { workspace, channel, ts, emoji: "ticket" }` so users know it's tracked. End with a summary: N bugs filed, N feature requests noted, N questions left for human reply.

## What it does

Reads a support channel, classifies, files real Linear tickets for the bugs, and tags the original Slack messages with a ticket emoji so users get instant feedback that they were heard. PII gets redacted from descriptions before they hit Linear.

## Variations

- Use `linear_triage_inbox` first to dedupe against existing open issues before filing
- Add a Notion page per bug for richer write-up + screenshots
- Constrain the run to "since my last triage" by reading the timestamp of your last `:ticket:` reaction

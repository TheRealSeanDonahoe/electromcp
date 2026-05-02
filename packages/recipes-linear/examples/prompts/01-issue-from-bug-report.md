# File a Linear issue from a customer bug report

**For:** support / triage filing tickets from Slack DMs, emails, or GitHub issues
**Apps used:** Linear
**Tools used:** `app_attach_by_name`, `linear_create_issue`, `linear_triage_inbox`

## The prompt

> Attach to Linear via `app_attach_by_name { name: "Linear" }`. I'll paste a customer bug report below. First, dedupe via `linear_triage_inbox { team: "Eng", query: <first 60 chars of bug report> }` — if there's a similar open issue, tell me the URL and ask whether to comment vs file new. If new: file via `linear_create_issue { team: "Eng", title: <one-line summary>, description: <full bug report + repro steps + customer name (PII-redacted)>, priority: "Medium", labels: ["from-customer", "bug"], mode: "write" }`. Reply with the new issue URL and the assignee suggestion (whoever owns the area based on labels).
>
> Bug report: <paste bug report here>

## What it does

Dedupes against existing open issues, files a new Linear issue with structured metadata, and suggests an owner. PII is scrubbed from the description before submission.

## Variations

- Use `linear_comment { issueId, body }` instead of new-file when dedupe finds a match
- Auto-assign by reading team-area mappings from a Notion DB
- Cross-post the new issue link back to the originating Slack thread via `slack_send_message`

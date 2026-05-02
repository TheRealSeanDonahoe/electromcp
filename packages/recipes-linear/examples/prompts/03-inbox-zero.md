# Linear inbox zero in 5 minutes

**For:** any Linear user buried in @-mentions and notifications
**Apps used:** Linear
**Tools used:** `app_attach_by_name`, `linear_triage_inbox`, `linear_comment`, `linear_move_issue`

## The prompt

> Attach to Linear via `app_attach_by_name { name: "Linear" }`. Pull my inbox via `linear_triage_inbox { user: "me", filter: "unread" }`. For each item, classify: needs-reply, needs-action, FYI, noise. For each needs-reply, draft a 1-2 line response and ask for OK before posting via `linear_comment { issueId, body, mode: "write" }`. For each needs-action, suggest the action (move state, change assignee, set estimate) and prep the call without executing. For FYI, mark as read. For noise, mark as read and tell me which sender/channel to mute. End with a summary: N replied, N actions queued, N FYI archived, N muted-suggested.

## What it does

Walks every Linear inbox item with a classifier + drafted reply for the ones that matter, and surfaces "stop notifying me about X" suggestions for the noise. Inbox zero in one prompt.

## Variations

- Auto-execute FYI archive without confirmation (lowest-stakes)
- Add a parallel pass for issues you're assigned but haven't touched in 7+ days
- Pipe the muted-sender list into a saved Linear filter for permanent quiet

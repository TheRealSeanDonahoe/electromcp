# Linear cycle planning prep

**For:** EMs / leads prepping for a sprint planning meeting
**Apps used:** Linear
**Tools used:** `app_attach_by_name`, `linear_triage_inbox`, `linear_move_issue`, `linear_comment`

## The prompt

> Attach to Linear via `app_attach_by_name { name: "Linear" }`. For my "Eng" team's next cycle, list every issue in the backlog with priority Urgent or High via `linear_triage_inbox { team: "Eng", filters: { priority: ["Urgent", "High"], state: "Backlog" } }`. For each, show: title, priority, estimate (if set), labels, age in backlog. Flag any with no estimate as needing scoping. Suggest a cycle plan: which N issues to pull in to fit a 30-point cycle (assume each unestimated issue is 5pts as placeholder). For each suggested issue, prepare (but do not execute) a `linear_move_issue { issueId, cycle: "next" }` call. Print the plan as a checklist I can review and approve before any moves happen.

## What it does

Reads the backlog, surfaces the prioritized work, suggests a cycle composition under a point budget, and stages (without executing) the moves. You review and OK before anything changes.

## Variations

- Add `linear_comment` to ping the assignee for each unestimated issue asking for a point estimate
- Vary the budget (20pts for a 1-week cycle, 50pts for a 2-week one)
- Run with all priorities (not just Urgent/High) for a smaller team

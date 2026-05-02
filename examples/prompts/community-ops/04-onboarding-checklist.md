# Add member to Notion roster + Slack channels + welcome

**For:** community ops onboarding new program members
**Apps used:** Notion + Slack
**Tools used:** `app_attach_by_name`, `notion_search`, `notion_update_db_row`, `notion_create_page`, `slack_send_message`

## The prompt

> Attach to Notion via `app_attach_by_name { name: "Notion" }` and Slack via `app_attach_by_name { name: "Slack" }`. New member: `name = "Jordan Lee"`, `email = "jordan@example.com"`, `cohort = "2026-Q2"`, `channels = ["#general", "#cohort-q2", "#wins"]`. First, find the Roster database with `notion_search { query: "Roster" }`. Add Jordan via `notion_update_db_row { databaseId, properties: { Name, Email, Cohort, JoinedDate, Status: "Active" } }`. Then create a personal page for Jordan via `notion_create_page { parent: rosterDbId, title: "Jordan Lee — Onboarding", template: "member-template" }`. Finally, DM Jordan via `slack_send_message { workspace: "acme", channel: "@jordan@example.com", text: "Hi Jordan, welcome to the 2026-Q2 cohort. I've added you to #general, #cohort-q2, and #wins. Standups are Mondays 10am ET. Holler if anything's off." }`. Report each step's success/failure.

## What it does

Three-system onboarding (Notion roster + Notion personal page + Slack welcome DM) in one prompt with explicit success/failure per step. Audit log captures everything for SOC2 / compliance review.

## Variations

- Drive the new member info from a Google Form webhook or a CSV row instead of inline
- Add `linear_create_issue { title: "Onboard Jordan Lee", assignee: "you" }` to track follow-ups
- Skip the personal page if your roster doesn't use templated member pages

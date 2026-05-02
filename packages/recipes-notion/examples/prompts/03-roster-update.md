# Update a Notion roster from a CSV

**For:** community ops keeping a Notion member roster in sync with a sign-up CSV
**Apps used:** Notion
**Tools used:** `app_attach_by_name`, `notion_search`, `notion_update_db_row`, `notion_export_db`

## The prompt

> Attach to Notion via `app_attach_by_name { name: "Notion" }`. Find the "Roster" database via `notion_search { query: "Roster" }`. Read `~/Desktop/cohort-2026-q2.csv` (columns `name,email,cohort,track`). For each row: if a row with matching `email` already exists, update its `Cohort`, `Track`, and `Status: "Active"` via `notion_update_db_row { databaseId, rowId, properties, mode: "write" }`. If no match, add as a new row with `JoinedDate: today`. Then call `notion_export_db { databaseId, format: "csv" }` and save to `~/Desktop/roster-after-sync.csv` so I can verify. Print the diff: N added / N updated / N unchanged.

## What it does

Idempotent CSV → Notion roster sync with a verification export. Run it as many times as you want; only changed rows update.

## Variations

- Add a Slack DM (`slack_send_message`) to every newly added person
- Tag added rows with `Source: "2026-Q2 Onboarding"` for cohort tracking
- Run with `mode: "readonly"` first to preview changes before flipping to `write`

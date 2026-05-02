# Export a Notion database to CSV / JSON

**For:** anyone who needs Notion data in a real spreadsheet for a meeting / report
**Apps used:** Notion
**Tools used:** `app_attach_by_name`, `notion_search`, `notion_export_db`

## The prompt

> Attach to Notion via `app_attach_by_name { name: "Notion" }`. Find my "Customer Pipeline" database via `notion_search { query: "Customer Pipeline" }`. Export every row via `notion_export_db { databaseId, format: "csv", filter: { Stage: { isNot: "Closed - Lost" } }, properties: ["Company", "Stage", "ARR", "Owner", "NextStep", "LastTouch"] }` and save to `~/Desktop/pipeline-2026-05-02.csv`. Also produce a JSON version at `~/Desktop/pipeline-2026-05-02.json` for tooling. Print a summary: total rows exported, breakdown by Stage, total ARR sum. Redact any email / phone in the NextStep field before writing (recipe template's PII default).

## What it does

Pulls a filtered subset of a Notion database to local CSV + JSON with a summary breakdown. PII redaction is on by default, so exports are safe to share.

## Variations

- Filter by `LastTouch` date for "stale deals" reports
- Schedule via `/loop weekly` to land Monday morning
- Pipe the JSON into a downstream tool (Slack post, Linear issues, sheets sync)

# Fill a Notion page from a template

**For:** anyone creating structured pages from a template repeatedly (meeting notes, retros, project briefs)
**Apps used:** Notion
**Tools used:** `app_attach_by_name`, `notion_search`, `notion_create_page`

## The prompt

> Attach to Notion via `app_attach_by_name { name: "Notion" }`. Find the "Meeting Notes" template via `notion_search { query: "Meeting Notes template" }`. Create a new page from it via `notion_create_page { parent: <Meetings DB id>, title: "Product Sync — 2026-05-02", template: "Meeting Notes", properties: { Date: "2026-05-02", Attendees: ["Sean", "Jordan", "Casey"], Type: "Sync" }, mode: "write" }`. Pre-fill these sections: Agenda — "Q3 roadmap progress, blocker review, Friday's launch readiness"; Action Items — leave empty for me to fill; Decisions — leave empty. Reply with the page URL.

## What it does

Creates a new templated Notion page with structured properties pre-filled, leaving the body sections you'll edit during the meeting blank. Saves 90 seconds of clicking before every recurring meeting.

## Variations

- Schedule via `/loop weekly` for recurring meeting types (every Monday, every retro)
- Pull the attendee list from a Google Calendar event via separate calendar MCP if available
- Add a `linear_create_issue` link block at the bottom for any blockers raised

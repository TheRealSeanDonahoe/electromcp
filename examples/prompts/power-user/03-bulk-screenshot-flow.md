# Walk through every screen and screenshot it

**For:** power users documenting an app or capturing visuals for a bug report
**Apps used:** any Electron app
**Tools used:** `app_attach_by_name` (or `app_launch`), `ui_accessibility_snapshot`, `ui_click_text`, `ui_screenshot`, `ui_wait_for`

## The prompt

> Attach to my Notion via `app_attach_by_name { name: "Notion" }`. Use `ui_accessibility_snapshot` to enumerate every clickable item in the left sidebar. For each one: click it via `ui_click_text { text: "<sidebar label>" }`, wait 800ms with `ui_wait_for { timeout: 800 }` for the page to render, take a `ui_screenshot`, save it to `~/Desktop/notion-tour/<sidebar-label>.png`. After every screen, snapshot the a11y tree and tell me if the page loaded successfully (look for an error banner). End with a markdown index file listing all screens captured + any failures.

## What it does

Crawls the entire navigable surface of an app and captures a screenshot per screen with a written index. Useful for changelog visuals, design reviews, or filing bug reports with full state.

## Variations

- Add `app_record_video { outputPath: "~/Desktop/notion-tour.webm" }` before the walk for a full screencast
- Constrain the crawl with a max-depth or label-pattern filter (`only labels matching /Project/`)
- Use `ui_screenshot_match` instead to baseline-diff the tour over time

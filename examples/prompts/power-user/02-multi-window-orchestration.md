# Compose actions across two windows

**For:** power users coordinating work between Slack + Linear (or any two Electron apps)
**Apps used:** Slack + Linear (any two)
**Tools used:** `app_attach_by_name`, `window_list`, `window_switch`, `window_get_by_title`, `ui_accessibility_snapshot`, `ui_click_text`

## The prompt

> Attach to Slack via `app_attach_by_name { name: "Slack" }` and Linear via `app_attach_by_name { name: "Linear" }`. Call `window_list` on each so I can see every window. In Slack, switch to the `#bugs` channel via `window_switch { titleSubstring: "#bugs" }` and snapshot the last 20 messages with `ui_accessibility_snapshot`. For each message that looks like a bug report (mentions error, crash, broken, doesn't work), switch to Linear via `window_get_by_title { titleSubstring: "Linear" }` and walk me through filing it: title from message text, paste the message body in the description, set priority Medium. Pause for my confirm before each Linear submit.

## What it does

Treats two running apps as one workspace. The AI shuttles between windows, reads context from one, and acts in the other — with a confirmation gate so it doesn't auto-file noise.

## Variations

- Swap Linear for Notion (`notion_create_page`) to file into a triage database instead
- Add a `ui_screenshot` of each Slack message before filing so the Linear ticket has visual context
- Drop the confirmation gate for full automation once you trust the filter

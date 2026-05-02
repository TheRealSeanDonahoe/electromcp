# Drive my already-running Slack / Discord / Cursor

**For:** power users with apps already open who want their AI to take the wheel
**Apps used:** any Electron app you didn't write
**Tools used:** `app_attach_by_name`, `ui_accessibility_snapshot`, `electron_main_state`, `window_list`

## The prompt

> Find my running Slack via `app_attach_by_name { name: "Slack" }`. If it errors with `not_connected`, tell me the exact relaunch command from the error message (Slack needs `--remote-debugging-port`). Once attached, call `window_list` so I can see every open window, then `ui_accessibility_snapshot` of the focused window so you understand the on-screen structure. Finally call `electron_main_state` and summarize: how many channels I'm in across all workspaces, which channel is focused, and the unread count if visible.

## What it does

Connects to the running app over CDP without modifying it, gives the AI structural awareness via the a11y tree, then summarizes your current state. From here you can chain into any recipe action.

## Variations

- Replace `Slack` with `Discord`, `Cursor`, `Notion`, `Linear`, `Code` (VS Code), or any Electron process name
- Chain into `slack_send_message` / `discord_send` / `notion_create_page` (recipes) for an action follow-up
- Use `browserview_list` and `browserview_evaluate` for apps that use BrowserViews (Notion, Linear)

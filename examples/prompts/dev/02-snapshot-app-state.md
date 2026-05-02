# Snapshot main-process state in one call

**For:** devs sanity-checking what their app actually looks like at runtime
**Apps used:** your app under test
**Tools used:** `app_launch`, `electron_main_state`, `electron_app_get_path`, `electron_app_get_metrics`

## The prompt

> Launch my Electron app via `app_launch { stubMode: 'auto' }`. Then call `electron_main_state` and give me a structured summary of: how many BrowserWindows are open and their titles, every `ipcMain.handle` channel registered, the full Menu tree, every Tray instance and its tooltip, the app's locale and theme, and whether `app.isReady()` is true. Then call `electron_app_get_path { name: "userData" }` and `electron_app_get_metrics` so I can see memory and process counts. Format it as a nervous-system snapshot — what's alive, what's listening, what's eating RAM.

## What it does

One prompt → a complete picture of the main process at this moment: window registry, IPC contract, menu/tray surface, environment, and resource usage. Saves five separate `app.evaluate(...)` round-trips.

## Variations

- Add `electron_clipboard_read` to also capture clipboard state
- Pipe the output into a markdown doc with a date stamp to track drift across versions
- Compare two snapshots (before/after refactor) to catch dropped IPC handlers

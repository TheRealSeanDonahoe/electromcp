# Stub every native dialog so tests stop hanging

**For:** devs whose CI keeps timing out on a forgotten `dialog.showOpenDialog`
**Apps used:** your app under test
**Tools used:** `app_launch`, `electron_stub_dialog`, `electron_stub_menu`, `electron_stub_tray`, `electron_stub_notification`, `electron_stub_shell_open_external`, `notification_assert`

## The prompt

> Launch my Electron app via `app_launch { stubMode: 'auto' }` — that single flag wires `electron_stub_dialog`, `electron_stub_menu`, `electron_stub_tray`, `electron_stub_notification`, and `electron_stub_shell_open_external` at boot. Then walk through the flow that previously hung: open File menu via `menu_click { path: "File > Open Recent > project.json" }`, trigger a notification by clicking the bell icon, and click any "Open in browser" link. After each action, tell me what the stub captured. Finish with `notification_assert { title: "Project loaded" }` and a one-line pass/fail summary.

## What it does

Replaces every native shell call (file dialogs, menus, tray clicks, OS notifications, `shell.openExternal`) with capture-only stubs at boot. Tests run end-to-end without ever hitting a real OS dialog or browser.

## Variations

- Use `electron_stub_dialog { type: "showOpenDialog", returnValue: { filePaths: ["/tmp/fixture.json"] } }` to inject specific test fixtures
- Run with `stubMode: 'noop'` if you only want to silence the calls without asserting against them
- Set `electron_shell_open_external { stub: 'capture' }` per-call if you're attaching to an already-running app

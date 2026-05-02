# Debug IPC: trace what crossed the bridge during a failing test

**For:** devs debugging an Electron app
**Apps used:** your app under test
**Tools used:** `app_launch`, `electron_ipc_listen`, `electron_ipc_traffic`, `electron_ipc_assert`, `ui_click_text`

## The prompt

> Launch my Electron app via `app_launch { stubMode: 'auto' }` from the current working directory. Immediately call `electron_ipc_listen` to start recording every channel. Walk through the failing flow: use `ui_click_text { text: "Save" }` to trigger the save action, then `ui_wait_for { text: "Saved" }` for completion (or 5s, whichever first). Then call `electron_ipc_traffic` and show me every IPC message that crossed the bridge with timestamps and serialization-boundary diagnostics. Highlight any payload that looks malformed, oversized, or duplicated. Finish by calling `electron_ipc_assert { channel: "save", calledTimes: 1 }` and tell me if it passed.

## What it does

Records every renderer→main `ipcRenderer.send` and every `ipcMain.handle` invocation during the flow, then surfaces the exact payload that's breaking your save dialog. The final assertion fails loudly if the IPC contract was violated.

## Variations

- Swap `ui_click_text` for `ui_click { selector: "[data-testid=save]" }` if you have stable test IDs
- Add `electron_ipc_replay` afterward to reproduce the captured trace deterministically in CI
- Use `electron_ipc_mock { channel: "save", returnValue: { ok: true } }` to test the renderer half in isolation

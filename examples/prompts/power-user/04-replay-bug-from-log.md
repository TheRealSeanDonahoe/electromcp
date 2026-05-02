# Reproduce the IPC sequence from yesterday's log

**For:** power users (and devs) who got a bug report with an attached IPC trace
**Apps used:** your app under test
**Tools used:** `app_launch`, `electron_ipc_listen`, `electron_ipc_replay`, `electron_ipc_traffic`, `app_console_logs`, `app_crash_status`

## The prompt

> Launch my Electron app via `app_launch { stubMode: 'auto' }`. Start `electron_ipc_listen` so we capture the new run for comparison. Read the recorded trace from `~/Desktop/bug-2026-05-01.json` and call `electron_ipc_replay { tracePath: "~/Desktop/bug-2026-05-01.json" }` to fire every IPC event in original order with original timing. After replay, call `app_console_logs` to grab any errors that surfaced, `app_crash_status` to check whether the renderer crashed, and `electron_ipc_traffic` so we can compare the new trace to the recorded one. Tell me the first divergence point — that's where the bug is.

## What it does

Replays a captured production IPC sequence into a local launch, captures the new run, and diffs against the original to pinpoint the first divergence — converting a flaky prod report into a local repro in one prompt.

## Variations

- Use `electron_on_crash { timeoutMs: 5000 }` to wait for the crash deterministically rather than polling
- Filter the replay to a single channel via `electron_ipc_replay { tracePath, channelFilter: "save" }`
- Save the new trace via `electron_ipc_traffic` output for shipping back as a "fixed" baseline

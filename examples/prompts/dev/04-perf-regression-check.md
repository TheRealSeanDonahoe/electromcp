# Did my last commit slow startup down?

**For:** devs about to push and worried about perf regression
**Apps used:** your app under test
**Tools used:** `app_launch`, `app_perf_snapshot`, `app_perf_assert`, `app_perf_trace_start`, `app_perf_trace_stop`

## The prompt

> Launch my Electron app via `app_launch { stubMode: 'auto' }`. Call `app_perf_snapshot` and report startup time, per-process metrics, RSS, heap, and the recent FPS sample. Then call `app_perf_assert { metric: "startup", under: 1500 }` and tell me whether we're under the 1500ms gate. If we're over budget, run `app_perf_trace_start { scenario: "startup" }`, restart the app via `app_stop` then `app_launch`, and `app_perf_trace_stop` to capture a Chromium tracing JSON. Tell me which phase ate the budget — main-ready, first-window-show, or first-paint.

## What it does

Hard-asserts the startup gate, and on failure captures a Chrome tracing profile so you can see exactly where the budget went. Wires into CI to break the build on regression.

## Variations

- Change the metric to `firstPaint` or `domContentLoaded` for renderer-side gates
- Add `app_perf_assert { metric: "rss", under: 250000000 }` to gate memory too
- Set `under` based on a baseline file so the gate auto-tightens as you optimize

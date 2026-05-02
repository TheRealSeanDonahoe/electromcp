# Catch visual regressions per OS

**For:** devs shipping UI changes who don't want a Mac-only baseline to break Linux CI
**Apps used:** your app under test
**Tools used:** `app_launch`, `ui_screenshot_match`, `app_screenshot_match_docker`, `ui_wait_for`

## The prompt

> Launch my Electron app via `app_launch { stubMode: 'auto' }`. Navigate to the Settings page (use `ui_click_text { text: "Settings" }` then `ui_wait_for { text: "Preferences" }`). Call `ui_screenshot_match { name: "settings" }` — this auto-masks the titlebar and traffic lights so cross-OS noise doesn't false-fail. If we're on the first run, accept the baseline; on subsequent runs, fail with the diff image path if pixels deviate beyond threshold. Repeat for the Profile and Notifications pages. Finish by reporting which baselines were created vs matched vs failed.

## What it does

Walks every reachable page and diffs against per-OS baseline PNGs with smart masking. The first run seeds baselines; every later run gates regressions, including font and chrome differences across macOS/Linux/Windows.

## Variations

- Use `app_screenshot_match_docker { url: "http://localhost:5173/settings" }` for a normalized cross-platform baseline of just the renderer
- Add `mask` regions for time-sensitive widgets (clocks, "last updated" badges)
- Combine with `app_set_color_scheme { value: "dark" }` to baseline both light and dark modes in one run

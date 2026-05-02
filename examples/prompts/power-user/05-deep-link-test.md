# Fire a deep link and assert routing

**For:** power users / devs validating custom-protocol handlers (`acme://settings`)
**Apps used:** your app under test
**Tools used:** `app_launch`, `app_deeplink_register`, `app_deeplink_fire`, `app_deeplink_simulate_cold_start`, `app_deeplink_assert`, `ui_accessibility_snapshot`

## The prompt

> Launch my Electron app via `app_launch { stubMode: 'auto' }`. Register the `acme://` scheme with `app_deeplink_register { scheme: "acme" }`. Then fire a warm-start deep link with `app_deeplink_fire { url: "acme://settings/notifications" }` and verify routing landed by calling `ui_accessibility_snapshot` and confirming the Notifications panel is visible. Then call `app_deeplink_assert { scheme: "acme", path: "/settings/notifications" }`. Now do the cold-start variant: `app_deeplink_simulate_cold_start { url: "acme://settings/profile" }` (this relaunches with the URL prepended to argv), wait for the window, snapshot, assert. Tell me which paths routed correctly and which fell back to the default route.

## What it does

Tests both warm-start (`open-url` / `second-instance`) and cold-start (relaunch with argv) deep-link paths in one flow. Cold-start is fully turnkey; warm-start needs the `__deeplink__.events` instrumentation snippet at boot.

## Variations

- Test multiple schemes in one run by chaining several `app_deeplink_register` + `app_deeplink_fire` pairs
- Combine with `electron_ipc_listen` to confirm the route triggered the expected IPC handler
- Add `app_deeplink_unregister` at the end if your tests pollute the OS-level scheme registration

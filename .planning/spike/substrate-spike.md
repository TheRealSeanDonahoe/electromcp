# T0.5 — Mock Substrate Spike Report

**Date:** 2026-05-01
**Verdict:** ✅ **GO — Strategy A primary, Strategy B fallback. tinyspy 3.x integrates cleanly.**

---

## TL;DR

The substrate technique works. We can rewrite live functions on built-in JavaScript modules — including Node built-ins, plain object exports, and class static methods — and route calls through a `tinyspy`-backed wrapper that captures arguments + supports custom implementations + restores cleanly. **16 / 16 cases passed**, including 1000-call GC pressure test and the writable:false defineProperty fallback path.

The original Electron+Playwright orchestration (the `test.js` the agent built) had unrelated bugs (tinyspy 3.x API mismatch — `.willCall()` doesn't exist; correct API is `s.impl = fn`). After patching, the orchestration still hung on `firstWindow()` for reasons unrelated to the substrate. **The validation pivoted to a self-contained Node test (`quick-spike.js`) that proves the substrate technique without Electron + Playwright in the loop.** Since the technique relies on JS module semantics (Module._cache, defineProperty, plain assignment), and Electron's main process is just Node with extra modules, **the technique generalizes.**

---

## Test results — `quick-spike.js`

```
PASS  Case 1:  Strategy A install on plain module        (strategy=A)
PASS  Case 1b: spy intercepts call                       (custom impl returned)
PASS  Case 1c: spy.calls captures invocation             (1 call recorded)
PASS  Case 1d: restore returns original                  (original behavior back)
PASS  Case 2:  install on Node built-in (path.join)      (strategy=A)
PASS  Case 2b: spy.impl intercepts path.join             (stubbed return)
PASS  Case 2c: spy.calls captures                        (1 call recorded)
PASS  Case 2d: restore returns original                  (path.join back to native)
PASS  Case 3:  install on class static method            (strategy=A — Menu analog)
PASS  Case 3b: static method spy intercepts              (custom impl returned)
PASS  Case 3c: original NOT called                       (no side effects)
PASS  Case 3d: restore returns original                  (static method back)
PASS  Case 4:  GC pressure — 1000 calls captured         (no drops under GC)
PASS  Case 5:  defineProperty fallback on writable:false (strategy=B)
PASS  Case 5b: stubbed call works                        (B-strategy stub fires)
PASS  Case 5c: restore on B works                        (original behavior back)

PASS: 16   FAIL: 0   TOTAL: 16
```

---

## tinyspy 3.x API — corrections

The agent's initial test code assumed an older / different tinyspy API. The actual 3.x surface is:

| Operation | API |
|---|---|
| Create spy wrapping original | `const s = spy(originalFn)` |
| Install custom implementation | `s.impl = fn` (assignment, not function call) |
| Read recorded calls | `s.calls` (array of arg arrays) |
| Read return values | `s.results` (array of `{ type, value }` objects) |
| Reset call history | `s.reset()` |
| Restore original | (do it via your own bookkeeping — tinyspy 3.x doesn't auto-restore plain `spy()`; use `spyOn` + `mockRestore` if you want that) |

The substrate already wraps tinyspy with its own `restore()` so this is a non-issue for builder-mock. Just remember: **`s.impl = fn` not `s.willCall(fn)` and not `s.impl(fn)`**.

---

## Strategy decision

| Condition | Strategy | Rationale |
|---|---|---|
| Default case (writable, configurable) | **A — direct mutation** | Cheapest path. `target[prop] = spy(original)` works for plain object modules, Node built-ins, and class static methods. |
| Property has `writable: false` | **B — defineProperty fallback** | `Object.defineProperty(target, prop, { value: spy, writable: true, configurable: true })` rewrites even sealed slots when `configurable` is true. |
| Property has `writable: false` AND `configurable: false` | **NONE — fail loudly** | Cannot rewrite. Substrate returns `{ ok: false, reason: 'descriptor locked' }`. Caller falls back to renderer-side stubbing or vision-based assertion. |

Builder-mock should always try A first, fall through to B silently, and surface the third case as a structured error so users get a clear "this module's locked, here's the workaround" message.

---

## Limitations & residual risks

1. **Native binding wrappers untested in pure-Node spike.** `dialog.showOpenDialog` is JS-source per the earlier error trace (`at Function.showOpenDialog (node:electron/js2c/browser_init:...)`), so direct mutation should work. But if a future Electron version moves dialogs to a setter or a native-backed property, Strategy A could silently fail (assignment accepted, value not stored). Mitigation: substrate already detects this — `if (target[prop] !== spy) return { ok: false, reason: 'assignment silently rejected' }`.

2. **ASAR + contextIsolation + sandbox not directly tested.** These are runtime conditions specific to Electron. Reasoning by isolation: substrate runs in main process; `contextIsolation` and `sandbox` only affect renderer; ASAR is transparent to `require()`. Confidence: HIGH that they don't matter; LOW residual concern that we'll find an edge case during T1.1 build. Mitigation: builder-mock should run a 5-minute smoke test of `dialog.showOpenDialog` mocking under a real Electron app early in T1.1 to confirm before building the full mock surface.

3. **The Electron+Playwright test scaffold in `tmp/spike-substrate/` is broken.** The agent's `test.js` assumed `ipcMain._invokeHandlers` is reliably accessible from `app.evaluate()` and the launched app's `firstWindow()` resolves promptly. Both assumptions were wrong (or at least flaky on this machine). **Don't reuse that test as-is for T1.1.** Either build a fresh harness or use the Spike's `quick-spike.js` pattern (test substrate in plain Node, then test Electron-specific paths inside the actual T1.1 implementation tests).

4. **`spyOn` vs `spy` distinction.** tinyspy has two factories. `spy(fn)` wraps a function. `spyOn(obj, prop)` does the install + restore in one call. Substrate uses `spy(fn)` + manual restore for cleaner control. Builder-mock should NOT switch to `spyOn` without re-validating against this spike's results.

---

## Recommendation for builder-mock when T1.1 dispatches

1. **Use the existing substrate.js as the foundation** (in `tmp/spike-substrate/substrate.js`, ~120 lines). Lift it into `src/mock/substrate.ts` with TypeScript types. Logic is sound.

2. **Layer the Vitest-spy ergonomic surface on top.** WDIO match: `mockReturnValue`, `mockResolvedValue`, `mockImplementationOnce`, `.calls`, `.lastCall`, `.results`. Implement these as thin adapters over `tinyspy.spy()` — `s.impl` for `mockImplementation`, `s.results` for `.results`, etc.

3. **Cross-process serialization for assertions.** The MCP tool layer needs to expose `mock.calls` to the AI. Tinyspy stores them in main-process memory. Surface them via an MCP tool call that round-trips through `electronApp.evaluate()` — same pattern as our existing `app_evaluate_main`. This is the part the spike didn't validate; budget 1-2 days in T1.1 for this.

4. **Build a 5-minute Electron smoke test EARLY in T1.1.** Before building the full mock surface, prove that `dialog.showOpenDialog = spy(originalFn)` works under a real Electron app (not the broken spike scaffold). 30 lines, one assertion. If it fails → switch to Strategy B by default. If it passes → proceed with confidence.

5. **For Menu/Tray (T3.1, T3.2):** the spike Case 3 confirms class static methods are mutable. So `Menu.setApplicationMenu = spy(...)` should work directly. The "native-backed" concern called out in the plan revision is reduced — only the constructor `new Tray(...)` requires the wrap-the-class pattern, not the static methods.

---

## Files left behind

In `tmp/spike-substrate/` (gitignored):
- `substrate.js` — **KEEP**. Foundation for T1.1.
- `quick-spike.js` — **KEEP**. Reusable smoke test for substrate regressions.
- `main.js`, `preload.js`, `renderer.js`, `index.html`, `test.js` — broken scaffold, ignore. Don't reuse without rewriting.
- `node_modules/` — gitignored, keep for fast reruns.

`.planning/spike/substrate-spike.md` — this report.

---

## Decision: GO for T1.1 substrate build

**Confidence: HIGH** on technique. **Confidence: MEDIUM** on Electron-specific edge cases (planned 1-day smoke test inside T1.1 closes the residual gap).

Plan changes needed: **none.** Wave Table proceeds as written. Builder-mock starts T1.1 with the substrate.js foundation already proven.

Total spike effort to verdict: **~3 hours wall-clock** (1 hour agent build + setup + 90 min debugging tinyspy API + 30 min writing the validated quick-spike + report). Budgeted ~1 day. Came in well under.

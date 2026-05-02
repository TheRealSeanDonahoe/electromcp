# Contributing to `@electromcp/recipes-linear`

Linear ships UI changes regularly but has **better-than-average test attribute hygiene** — `data-id` per issue, ARIA-correct buttons. Selectors still rot when major redesigns land. This doc is the well-trodden path for keeping the catalog fresh.

## Selector regen flow (the only thing most PRs do)

1. **Confirm the breakage.** Run a recipe tool against the latest Linear and observe the failure. The error names the missing selector.
2. **Quit Linear and relaunch with CDP enabled:**
   ```bash
   # macOS
   osascript -e 'quit app "Linear"' \
     && open -a Linear --args --remote-debugging-port=9222
   ```
   Verify: `curl -s http://localhost:9222/json/version | head -3`.
3. **Capture a fresh snapshot** using `@electromcp/selector-tools`:
   ```bash
   npx selector-tools capture \
     --port 9222 \
     --states 'inbox,issue,project,comment' \
     --out packages/recipes-linear/selectors.<new-version>.json
   ```
   The version comes from the in-app About dialog.
4. **Diff against the previous catalog:**
   ```bash
   npx selector-tools diff \
     packages/recipes-linear/selectors.<old>.json \
     packages/recipes-linear/selectors.<new>.json
   ```
5. **Open a PR** with title `selectors: bump linear to <version>`. **Selector-only PRs auto-merge if green.**

## Linear-specific selector notes

- Issue list items: `[data-id^="issue-"]` is stable. Use `priority: 'css'` and treat `data-id` as preferred over class-name fallbacks.
- Status / project pickers: `[role="button"][aria-label*="Status"]` etc. Pickers open into modals — selectors for the modal contents go in the same catalog under a separate state.
- Comment input: `[contenteditable="true"][data-placeholder*="comment"]`. Submission is keypress (Cmd+Enter) on the input, not a button click.

## Sunset policy

If `selectors.*.json` files go **>30 days** without a refresh PR, `loadSelectors()` emits a stale warning. After **>90 days** the warning escalates and the package is marked `deprecated` on npm.

## Adding a new tool

Pattern matches `recipes-slack/CONTRIBUTING.md`. Wrap every tool through `recipe.runTool({ name, isWrite, args, handler })`. Every Linear tool accepts a `team` arg (forwarded as `workspace` for the scope check) — `assertScope` rejects empty action objects so this is required for the readonly gate to be reachable.

## Security review

Don't bypass `redactObject` defaults. Don't change `mode: 'readonly'` to `'write'` without explicit caller opt-in. Reviewers will block PRs that loosen recipe defaults.

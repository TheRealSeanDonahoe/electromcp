# Contributing to `@electromcp/recipes-discord`

Discord ships UI changes weekly and uses generated CSS class names. The selector catalog **will** rot — that's the cost of attaching to a live consumer app. This doc is the well-trodden path for keeping selectors fresh.

## Selector regen flow (the only thing most PRs do)

1. **Confirm the breakage.** Run a recipe tool against the latest Discord and observe the failure. The error message names the missing selector.
2. **Quit Discord and relaunch with CDP enabled:**
   ```bash
   # macOS
   osascript -e 'quit app "Discord"' \
     && open -a Discord --args --remote-debugging-port=9222
   # Linux
   pkill -f Discord ; discord --remote-debugging-port=9222 &
   # Windows (PowerShell)
   Stop-Process -Name Discord ; Start-Process discord -ArgumentList '--remote-debugging-port=9222'
   ```
   Verify: `curl -s http://localhost:9222/json/version | head -3`.
3. **Capture a fresh snapshot** using `@electromcp/selector-tools`:
   ```bash
   npx selector-tools capture \
     --port 9222 \
     --states 'app' \
     --out packages/recipes-discord/selectors.<new-version>.json
   ```
   The version comes from Settings → Advanced.
4. **Diff against the previous catalog:**
   ```bash
   npx selector-tools diff \
     packages/recipes-discord/selectors.<old>.json \
     packages/recipes-discord/selectors.<new>.json
   ```
5. **Open a PR** with title `selectors: bump discord to <version>`. CI runs `npm test --workspace=@electromcp/recipes-discord`. **Selector-only PRs auto-merge if green.**

## Discord-specific selector notes

Discord's CSS class names are hashed (`channel-1ja-xz`) and **change between every release**. Always prefer:
- `[role="..."][aria-label*="..."]` (stable across releases)
- `[data-list-item-id^="..."]` (stable for list items)

Avoid raw class selectors as primaries; only use them in `fallbackChain` as last resorts.

## Sunset policy

If `selectors.*.json` files go **>30 days** without a refresh PR, `loadSelectors()` emits a stale warning. After **>90 days** the warning escalates and the package is marked `deprecated` on npm.

## Adding a new tool

Pattern matches `recipes-slack/CONTRIBUTING.md`. Wrap every tool through `recipe.runTool({ name, isWrite, args, handler })` so security primitives run on every call. DM tools should key scope by `account` (not `channel`) to map onto `auth_scope.allow.accounts`.

## Security review

Don't bypass `redactObject` defaults. Don't change `mode: 'readonly'` to `'write'` without explicit caller opt-in. Reviewers will block PRs that loosen recipe defaults.

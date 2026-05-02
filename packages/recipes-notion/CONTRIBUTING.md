# Contributing to `@electromcp/recipes-notion`

Notion ships UI changes weekly and exposes **fewer test attributes** than other consumer apps — selectors lean heavily on ARIA role+name. The catalog **will** rot. This doc is the well-trodden path for keeping it fresh.

## Selector regen flow (the only thing most PRs do)

1. **Confirm the breakage.** Run a recipe tool against the latest Notion and observe the failure. The error names the missing selector.
2. **Quit Notion and relaunch with CDP enabled:**
   ```bash
   # macOS
   osascript -e 'quit app "Notion"' \
     && open -a Notion --args --remote-debugging-port=9222
   ```
   Verify: `curl -s http://localhost:9222/json/version | head -3`.
3. **Capture a fresh snapshot** using `@electromcp/selector-tools`:
   ```bash
   npx selector-tools capture \
     --port 9222 \
     --states 'workspace,page,database,search' \
     --out packages/recipes-notion/selectors.<new-version>.json
   ```
   The version comes from Settings & members → Account → About.
4. **Diff against the previous catalog:**
   ```bash
   npx selector-tools diff \
     packages/recipes-notion/selectors.<old>.json \
     packages/recipes-notion/selectors.<new>.json
   ```
5. **Open a PR** with title `selectors: bump notion to <version>`. **Selector-only PRs auto-merge if green.**

## Notion-specific selector notes

- Always prefer `role-name` priority (`[role="searchbox"][aria-label="Search"]`).
- The page-content area uses `[contenteditable="true"][data-block-id]` — `data-block-id` is per-block UUID, so use the **attribute presence** form (`[data-block-id]`), not specific values.
- Database row selectors are `[role="row"]` within a `[role="grid"]` ancestor; tighten with `:has()` or sibling axes when needed.

## Sunset policy

If `selectors.*.json` files go **>30 days** without a refresh PR, `loadSelectors()` emits a stale warning. After **>90 days** the warning escalates and the package is marked `deprecated` on npm.

## Adding a new tool

Pattern matches `recipes-slack/CONTRIBUTING.md`. Wrap every tool through `recipe.runTool({ name, isWrite, args, handler })`. Workspace-keyed tools (most Notion ones) drive scope via `args.workspace`.

## Security review

Don't bypass `redactObject` defaults. Don't change `mode: 'readonly'` to `'write'` without explicit caller opt-in. Reviewers will block PRs that loosen recipe defaults.

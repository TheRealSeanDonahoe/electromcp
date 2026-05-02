# Contributing to `@electromcp/recipes-slack`

Slack ships UI changes weekly. The selector catalog **will** rot — that's not a bug, it's the cost of attaching to a live consumer app. This doc is the well-trodden path for keeping selectors fresh.

## Selector regen flow (the only thing most PRs do)

1. **Confirm the breakage.** Run a recipe tool against the latest Slack and observe the failure. The error message names the missing selector — e.g. `texty_input not found at any of: [data-qa="texty_input"], [role="textbox"][aria-label*="message"]`.
2. **Quit Slack and relaunch with CDP enabled:**
   ```bash
   osascript -e 'quit app "Slack"' \
     && open -a Slack --args --remote-debugging-port=9222
   ```
   Verify: `curl -s http://localhost:9222/json/version | head -3`.
3. **Capture a fresh snapshot** using `@electromcp/selector-tools`:
   ```bash
   npx selector-tools capture \
     --port 9222 \
     --states 'workspace,channel,thread,search' \
     --out packages/recipes-slack/selectors.<new-version>.json
   ```
   The version comes from `slack --version` or About → Slack.
4. **Diff against the previous catalog** to see what moved:
   ```bash
   npx selector-tools diff \
     packages/recipes-slack/selectors.<old>.json \
     packages/recipes-slack/selectors.<new>.json
   ```
5. **Open a PR** with title `selectors: bump slack to <version>`. CI runs `npm test --workspace=@electromcp/recipes-slack`. **Selector-only PRs auto-merge if green.** No human review needed for selector bumps.

## Sunset policy

If `selectors.*.json` files in this package go **>30 days** without a refresh PR landing, `loadSelectors()` emits a stale warning at recipe construction. After **>90 days** the warning escalates and the package is marked `deprecated` on npm. This prevents zombie packages — if nobody is keeping selectors fresh, agents shouldn't keep firing them blindly.

## Adding a new tool

Tools beyond `slack_read_channel`, `slack_send_message`, `slack_search`, and `slack_react` are welcome. Pattern:

1. Add the tool's selectors to every shipped `selectors.*.json` (regen via the flow above).
2. Add the tool file under `src/tools/<tool-name>.ts`. Wrap through `recipe.runTool({ name, isWrite, args, handler })` so the security pipeline (assertScope → readonly → handler → PII redact → audit) runs.
3. Export it from `src/index.ts`.
4. Add tests under `test/<tool-name>.test.js` — at minimum: happy path, scope rejection, readonly block (if `isWrite: true`), and PII redaction default.

## Security review

Any tool that returns text scraped from Slack **must not** bypass `redactObject`. Don't pass `pii: 'allow'` as a default. If a caller wants raw payloads they opt in explicitly per call. Reviewers will block PRs that change recipe defaults.

## Reporting selector breakage without fixing

Open an issue with title `selectors: slack <version> broken` and paste:
- The Slack version
- The recipe tool that failed
- The full error message
- A screenshot of the failing UI region

Someone running Slack on that version will pick it up.

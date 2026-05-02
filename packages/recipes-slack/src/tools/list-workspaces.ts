// slack_list_workspaces — enumerate logged-in Slack workspaces.
//
// Read-only. Slack's desktop client renders a vertical workspace switcher in
// the far-left rail; each entry is a button with the workspace name in its
// `aria-label`. We scrape that list rather than poking IPC because the
// switcher works the same across all Slack versions we support and survives
// minor Slack UI rev'd CSS / data-qa attribute renames.
//
// Notably this tool does NOT need a workspace arg — it's the discovery tool
// you'd call BEFORE you knew which workspace to scope subsequent calls to.
// We pass `account: '*'` (or the first allowed scope target) so assertScope
// has something to chew on; without it, an empty action object would throw.

import type { Recipe } from '@electromcp/recipes-template';
import type { SlackElectronApp, SlackPage } from '../types.js';
import { defaultActionTarget, resolveSelector } from '../selectors-helper.js';

export type SlackListWorkspacesArgs = {
  recipe: Recipe;
  electronApp: SlackElectronApp;
};

export type SlackWorkspaceInfo = {
  /** Display name as shown in the switcher's `aria-label`. */
  name: string;
  /** The aria-label string verbatim — useful for downstream selector targeting. */
  ariaLabel: string;
};

export type SlackListWorkspacesResult = {
  workspaces: SlackWorkspaceInfo[];
};

export async function slackListWorkspaces(
  args: SlackListWorkspacesArgs,
): Promise<SlackListWorkspacesResult> {
  const { recipe, electronApp } = args;

  // Scope demands a non-empty action object. Discovery tools have no natural
  // target, so we synthesize one from the recipe's allowlist. If the operator
  // didn't allow any workspaces/channels, assertScope throws — correctly.
  const fallback = defaultActionTarget(recipe);

  return recipe.runTool({
    name: 'slack_list_workspaces',
    isWrite: false,
    args: { ...fallback },
    handler: async () => {
      const page = await electronApp.firstWindow();
      const workspaces = await scrapeSwitcher(page, recipe);
      return { workspaces };
    },
  });
}

async function scrapeSwitcher(
  page: SlackPage,
  recipe: Recipe,
): Promise<SlackWorkspaceInfo[]> {
  const switcherSel = resolveSelector(recipe, 'workspace_switcher');
  return page.$$eval<SlackWorkspaceInfo[]>(switcherSel, (els: Element[]) => {
    return els.map((el) => {
      const ariaLabel = el.getAttribute('aria-label') ?? '';
      // The aria-label is typically `"Acme — Slack"` or `"Acme workspace"`;
      // we strip the common suffix patterns to derive a clean name.
      const name = ariaLabel
        .replace(/\s+(?:workspace|—\s*Slack)\s*$/i, '')
        .trim();
      return { name: name || ariaLabel, ariaLabel };
    });
  });
}

// linear_list_teams — readonly. Opens Linear's team switcher in the sidebar
// and returns the list of teams visible to the agent.
//
// Scope semantics: `assertScope` requires every action to specify at least
// one of workspace/channel/account, so this tool needs *some* team value to
// pass the gate. Two ways to satisfy that:
//
//   1. Caller passes `team` explicitly (the team they want to "speak as").
//   2. Caller relies on `defaultWorkspace` injection from createLinearRecipe
//      — runTool fills `args.workspace` for them.
//
// If neither is set, the call fails the scope check loudly. That's the
// right outcome: a recipe with no allowlisted team has no business reading
// Linear at all.

import type { Recipe } from '@electromcp/recipes-template';
import { getSelector } from '../selectors.js';
import type { LinearElectronApp } from '../page.js';

export type LinearTeam = {
  id: string;
  name: string;
};

export type LinearListTeamsOpts = {
  recipe: Recipe;
  electronApp: LinearElectronApp;
  /**
   * Team to act as for scope validation. Optional — if omitted, the
   * recipe's `defaultWorkspace` (set on createLinearRecipe) is used.
   * One of the two MUST resolve to a value, otherwise assertScope throws.
   */
  team?: string;
};

export async function linearListTeams(
  opts: LinearListTeamsOpts,
): Promise<LinearTeam[]> {
  const { recipe, electronApp, team } = opts;

  return recipe.runTool({
    name: 'linear_list_teams',
    isWrite: false,
    // Pass team only if explicitly provided; defaultWorkspace injection in
    // runTool fills the gap when caller relies on the recipe-level default.
    args: team !== undefined ? { workspace: team, team } : {},
    handler: async () => {
      const page = await electronApp.firstWindow();

      const switcherSel = getSelector(recipe.selectors, 'team_switcher');
      const itemSel = getSelector(recipe.selectors, 'team_item');

      // Open the team switcher menu in the sidebar.
      await page.locator(switcherSel).click();

      const items = await page.locator(itemSel).all();
      const out: LinearTeam[] = [];
      for (const item of items) {
        // data-id is `team-<slug>`; strip the prefix for the public id.
        const raw = (await item.getAttribute('data-id')) ?? '';
        const id = raw.startsWith('team-') ? raw.slice('team-'.length) : raw;
        const name = ((await item.textContent()) ?? '').trim();
        out.push({ id, name });
      }
      return out;
    },
  });
}

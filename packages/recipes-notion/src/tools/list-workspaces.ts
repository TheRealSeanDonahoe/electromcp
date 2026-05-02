// notion_list_workspaces — readonly. Walks Notion's workspace switcher
// (top-left sidebar) and returns the list of available workspace names.
//
// TODO(selectors): the `workspace_picker` state was bootstrapped from a
// best-guess at Notion 3.0.0's switcher DOM. Live capture should refine
// the `workspace_switcher_button` and `workspace_switcher_item` primaries
// against a real running app and append harder-anchored fallbacks.

import type { Recipe } from '@electromcp/recipes-template';
import type { ElectronAppLike, LocatorLike } from './types.js';
import { getSelector } from './selectors.js';

export type NotionListWorkspacesArgs = {
  recipe: Recipe;
  electronApp: ElectronAppLike;
};

export type NotionListWorkspacesResult = {
  workspaces: string[];
};

export async function notionListWorkspaces(
  args: NotionListWorkspacesArgs,
): Promise<NotionListWorkspacesResult> {
  const { recipe, electronApp } = args;
  // Discovery tool — runs BEFORE scope is knowable. Pass a sentinel
  // workspace synthesized from the recipe's first allowed scope target
  // so assertScope has something to chew on. If no allowlist is configured,
  // fall through to '*' so callers with permissive scope can still discover.
  const allowed =
    (recipe.config as { scope?: { allow?: { workspaces?: string[] } } }).scope?.allow?.workspaces?.[0]
    ?? (recipe.config as { defaultWorkspace?: string }).defaultWorkspace
    ?? '*';
  return recipe.runTool<NotionListWorkspacesResult>({
    name: 'notion_list_workspaces',
    isWrite: false,
    args: { workspace: allowed },
    handler: async () => {
      const page = await electronApp.firstWindow();

      // Click the switcher button to expand the workspace menu.
      const switchSel = getSelector(recipe, 'workspace_switcher_button', 'workspace_picker');
      const switchBtn = page.locator(switchSel.primary);
      if (switchBtn.click) await switchBtn.click();

      // Enumerate the menu items.
      const itemSel = getSelector(recipe, 'workspace_switcher_item', 'workspace_picker');
      const items = page.locator(itemSel.primary);
      const list: LocatorLike[] = items.all ? await items.all() : [];

      const workspaces: string[] = [];
      for (const item of list) {
        const text = item.innerText
          ? await item.innerText()
          : item.textContent
            ? (await item.textContent()) ?? ''
            : '';
        const trimmed = text.trim();
        if (trimmed) workspaces.push(trimmed);
      }

      return { workspaces };
    },
  });
}

// linear_triage_inbox — readonly. Opens the Inbox view, enumerates issue
// list items, and returns { id, title, status } per issue. PII redaction is
// applied by recipe.runTool, so we don't worry about it here.

import type { Recipe } from '@electromcp/recipes-template';
import { getSelector } from '../selectors.js';
import type { LinearElectronApp } from '../page.js';

export type LinearInboxItem = {
  id: string;
  title: string;
  status: string;
};

export type LinearTriageInboxOpts = {
  recipe: Recipe;
  /** Linear team to triage. Maps to assertScope's `workspace` field. */
  team: string;
  electronApp: LinearElectronApp;
};

export async function linearTriageInbox(
  opts: LinearTriageInboxOpts,
): Promise<LinearInboxItem[]> {
  const { recipe, team, electronApp } = opts;

  return recipe.runTool({
    name: 'linear_triage_inbox',
    isWrite: false,
    args: { workspace: team, team },
    handler: async () => {
      const page = await electronApp.firstWindow();

      const inboxSel = getSelector(recipe.selectors, 'inboxButton');
      const itemSel = getSelector(recipe.selectors, 'issueListItem');
      const statusSel = getSelector(recipe.selectors, 'statusPicker');

      await page.locator(inboxSel).click();

      const items = await page.locator(itemSel).all();
      const out: LinearInboxItem[] = [];
      for (const item of items) {
        const id = (await item.getAttribute('data-id')) ?? '';
        const title = ((await item.textContent()) ?? '').trim();
        const status = ((await item.locator(statusSel).textContent()) ?? '').trim();
        out.push({ id, title, status });
      }
      return out;
    },
  });
}

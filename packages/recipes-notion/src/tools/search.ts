// notion_search — readonly. Drives the global searchbox and returns matches.
//
// Returns shape: { hits: Array<{ title: string; snippet: string }> }
// Hits are passed through the recipe's PII redactor (default-on) so emails /
// phone numbers in match snippets get sentinels.

import type { Recipe } from '@electromcp/recipes-template';
import type { ElectronAppLike } from './types.js';
import { getSelector } from './selectors.js';

export type NotionSearchHit = {
  title: string;
  snippet: string;
};

export type NotionSearchArgs = {
  recipe: Recipe;
  query: string;
  workspace?: string;
  electronApp: ElectronAppLike;
};

export type NotionSearchResult = {
  hits: NotionSearchHit[];
};

export async function notionSearch(args: NotionSearchArgs): Promise<NotionSearchResult> {
  const { recipe, query, workspace, electronApp } = args;
  return recipe.runTool<NotionSearchResult>({
    name: 'notion_search',
    isWrite: false,
    args: { workspace, query },
    handler: async () => {
      const page = await electronApp.firstWindow();
      const sel = getSelector(recipe, 'searchInput');
      const input = page.locator(sel.primary);
      if (input.fill) await input.fill(query);
      if (page.keyboard) await page.keyboard.press('Enter');

      const rowSel = getSelector(recipe, 'sidebarItem');
      const rows = page.locator(rowSel.primary);
      const list = rows.all ? await rows.all() : [];

      const hits: NotionSearchHit[] = [];
      for (const row of list) {
        const text = row.innerText
          ? await row.innerText()
          : row.textContent
            ? (await row.textContent()) ?? ''
            : '';
        if (!text) continue;
        const [title, ...rest] = text.split('\n');
        hits.push({ title: (title ?? '').trim(), snippet: rest.join(' ').trim() });
      }
      return { hits };
    },
  });
}

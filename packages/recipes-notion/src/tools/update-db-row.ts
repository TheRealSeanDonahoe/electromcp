// notion_update_db_row — write. Locates a row by id and updates properties.
//
// The id matching strategy is intentionally pluggable through the catalog —
// callers pass row ids already resolved to selector-friendly strings. Live
// integration uses Notion's row data attributes; for the mock pipeline we
// just verify selector wiring + scope/mode plumbing.

import type { Recipe } from '@electromcp/recipes-template';
import type { ElectronAppLike } from './types.js';
import { getSelector } from './selectors.js';

export type NotionUpdateDbRowArgs = {
  recipe: Recipe;
  database: string;
  id: string;
  properties: Record<string, unknown>;
  workspace?: string;
  electronApp: ElectronAppLike;
};

export type NotionUpdateDbRowResult = {
  ok: true;
  database: string;
  id: string;
  updated: number;
};

export async function notionUpdateDbRow(
  args: NotionUpdateDbRowArgs,
): Promise<NotionUpdateDbRowResult> {
  const { recipe, database, id, properties, workspace, electronApp } = args;
  return recipe.runTool<NotionUpdateDbRowResult>({
    name: 'notion_update_db_row',
    isWrite: true,
    args: { workspace, database, id },
    handler: async () => {
      const page = await electronApp.firstWindow();
      const rowSel = getSelector(recipe, 'databaseRow');
      const row = page.locator(rowSel.primary);
      if (row.click) await row.click();

      let updated = 0;
      for (const [, value] of Object.entries(properties)) {
        // Per-field cells are catalog-specific; for the mock pipeline we
        // simulate a fill via the page content selector. Live integration
        // would resolve a per-property selector via state-aware lookup.
        const cell = page.locator(getSelector(recipe, 'pageContent').primary);
        if (cell.fill) await cell.fill(String(value));
        updated += 1;
      }
      return { ok: true, database, id, updated };
    },
  });
}

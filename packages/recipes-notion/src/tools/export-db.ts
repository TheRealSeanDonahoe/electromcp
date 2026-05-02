// notion_export_db — readonly. Pulls all visible rows of a database view
// and serialises to csv or json. Defaults to csv.
//
// The actual Notion Electron client supports an "Export" menu, but the
// menu-driven path requires a download intercept. For the v2.0 mock
// pipeline we read row text content and serialise it ourselves. Live
// implementation can swap the handler interior without changing the
// recipe shell.

import type { Recipe } from '@electromcp/recipes-template';
import type { ElectronAppLike } from './types.js';
import { getSelector } from './selectors.js';

export type NotionExportDbFormat = 'csv' | 'json';

export type NotionExportDbArgs = {
  recipe: Recipe;
  database: string;
  format?: NotionExportDbFormat;
  workspace?: string;
  electronApp: ElectronAppLike;
};

export type NotionExportDbResult = {
  format: NotionExportDbFormat;
  database: string;
  data: string;
  rowCount: number;
};

export async function notionExportDb(args: NotionExportDbArgs): Promise<NotionExportDbResult> {
  const { recipe, database, workspace, electronApp } = args;
  const format: NotionExportDbFormat = args.format ?? 'csv';

  return recipe.runTool<NotionExportDbResult>({
    name: 'notion_export_db',
    isWrite: false,
    args: { workspace, database, format },
    handler: async () => {
      const page = await electronApp.firstWindow();
      const rowSel = getSelector(recipe, 'databaseRow');
      const rows = page.locator(rowSel.primary);
      const list = rows.all ? await rows.all() : [];

      const records: string[] = [];
      for (const row of list) {
        const text = row.innerText
          ? await row.innerText()
          : row.textContent
            ? (await row.textContent()) ?? ''
            : '';
        records.push(text);
      }

      let data: string;
      if (format === 'json') {
        data = JSON.stringify(records.map((text) => ({ text })));
      } else {
        // Minimal CSV escaping — wraps every field, doubles internal quotes.
        const escape = (s: string) => `"${s.replace(/"/g, '""')}"`;
        data = ['text', ...records.map(escape)].join('\n');
      }

      return { format, database, data, rowCount: records.length };
    },
  });
}

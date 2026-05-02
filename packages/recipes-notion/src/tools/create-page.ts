// notion_create_page — write. Clicks "New page", fills title + content.
//
// Readonly mode blocks via the recipe template's mode guard.

import type { Recipe } from '@electromcp/recipes-template';
import type { ElectronAppLike } from './types.js';
import { getSelector } from './selectors.js';

export type NotionCreatePageArgs = {
  recipe: Recipe;
  parent?: string;
  title: string;
  content?: string;
  workspace?: string;
  electronApp: ElectronAppLike;
};

export type NotionCreatePageResult = {
  ok: true;
  title: string;
};

export async function notionCreatePage(args: NotionCreatePageArgs): Promise<NotionCreatePageResult> {
  const { recipe, title, content, workspace, electronApp } = args;
  return recipe.runTool<NotionCreatePageResult>({
    name: 'notion_create_page',
    isWrite: true,
    args: { workspace, title },
    handler: async () => {
      const page = await electronApp.firstWindow();

      const newBtn = page.locator(getSelector(recipe, 'newPageButton').primary);
      if (newBtn.click) await newBtn.click();

      const titleEl = page.locator(getSelector(recipe, 'pageTitle').primary);
      if (titleEl.fill) await titleEl.fill(title);

      if (content) {
        const body = page.locator(getSelector(recipe, 'pageContent').primary);
        if (body.fill) await body.fill(content);
        else if (body.type) await body.type(content);
      }

      return { ok: true, title };
    },
  });
}

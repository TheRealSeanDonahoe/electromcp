// @electromcp/recipes-notion — W7
//
// Notion recipe. Wraps the recipe-template factory to inject Notion-specific
// selectors and tool implementations. Selectors live alongside the package
// (`selectors.3.0.0.json`) and load eagerly via the template.
//
// Selector strategy: Notion ships fewer test attributes than Slack/Discord,
// so primaries are role+name (a11y tree). CSS fallbacks shipped per name.

import { createRecipe, type Recipe, type RecipeMode, type PiiPolicy } from '@electromcp/recipes-template';
import type { AuthScope } from './security-bridge.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { notionSearch } from './tools/search.js';
import { notionCreatePage } from './tools/create-page.js';
import { notionUpdateDbRow } from './tools/update-db-row.js';
import { notionExportDb } from './tools/export-db.js';

// At runtime this file lives in `dist/`; selectors live one level up alongside
// the package root. Resolve relative to the file URL so this works in both
// dist and source-checkout setups.
const HERE = dirname(fileURLToPath(import.meta.url));
// `dist/index.js` → package root holds the JSON catalog.
const PACKAGE_DIR = join(HERE, '..');

export type CreateNotionRecipeOpts = {
  appVersion: string;
  scope: AuthScope;
  mode?: RecipeMode;
  pii?: PiiPolicy;
};

export type NotionRecipe = {
  recipe: Recipe;
  search: typeof notionSearch;
  createPage: typeof notionCreatePage;
  updateDbRow: typeof notionUpdateDbRow;
  exportDb: typeof notionExportDb;
};

export function createNotionRecipe(opts: CreateNotionRecipeOpts): NotionRecipe {
  const recipe = createRecipe({
    appName: 'notion',
    appVersion: opts.appVersion,
    selectorsDir: PACKAGE_DIR,
    scope: opts.scope,
    mode: opts.mode,
    pii: opts.pii,
  });

  return {
    recipe,
    search: notionSearch,
    createPage: notionCreatePage,
    updateDbRow: notionUpdateDbRow,
    exportDb: notionExportDb,
  };
}

export { notionSearch, notionCreatePage, notionUpdateDbRow, notionExportDb };
export type { Recipe } from '@electromcp/recipes-template';
export type { AuthScope } from './security-bridge.js';

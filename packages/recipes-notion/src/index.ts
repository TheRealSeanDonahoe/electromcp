// @electromcp/recipes-notion — W7
//
// Notion recipe. Wraps the recipe-template factory to inject Notion-specific
// selectors and tool implementations. Selectors live alongside the package
// (`selectors.3.0.0.json`) and load eagerly via the template.
//
// Selector strategy: Notion ships fewer test attributes than Slack/Discord,
// so primaries are role+name (a11y tree). CSS fallbacks shipped per name.

import {
  createRecipe,
  type Recipe,
  type RecipeMode,
  type PiiPolicy,
  type RateLimitConfig,
} from '@electromcp/recipes-template';
import type { AuthScope } from './security-bridge.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { notionSearch } from './tools/search.js';
import { notionCreatePage } from './tools/create-page.js';
import { notionUpdateDbRow } from './tools/update-db-row.js';
import { notionExportDb } from './tools/export-db.js';
import { notionListWorkspaces } from './tools/list-workspaces.js';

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
  /**
   * Default workspace identifier injected into `args.workspace` when a
   * tool call omits it. Notion is heavily workspace-scoped, so most users
   * will set this once at boot rather than thread it through every call.
   */
  defaultWorkspace?: string;
  /**
   * Per-recipe-instance token-bucket rate limit. Defaults to template's
   * 10 tokens/sec, bucket of 10 if omitted.
   */
  rateLimit?: RateLimitConfig;
};

export type NotionRecipe = {
  recipe: Recipe;
  search: typeof notionSearch;
  createPage: typeof notionCreatePage;
  updateDbRow: typeof notionUpdateDbRow;
  exportDb: typeof notionExportDb;
  listWorkspaces: typeof notionListWorkspaces;
};

export function createNotionRecipe(opts: CreateNotionRecipeOpts): NotionRecipe {
  const recipe = createRecipe({
    appName: 'notion',
    appVersion: opts.appVersion,
    selectorsDir: PACKAGE_DIR,
    scope: opts.scope,
    mode: opts.mode,
    pii: opts.pii,
    ...(opts.defaultWorkspace !== undefined
      ? { defaultWorkspace: opts.defaultWorkspace }
      : {}),
    ...(opts.rateLimit !== undefined ? { rateLimit: opts.rateLimit } : {}),
  });

  return {
    recipe,
    search: notionSearch,
    createPage: notionCreatePage,
    updateDbRow: notionUpdateDbRow,
    exportDb: notionExportDb,
    listWorkspaces: notionListWorkspaces,
  };
}

export {
  notionSearch,
  notionCreatePage,
  notionUpdateDbRow,
  notionExportDb,
  notionListWorkspaces,
};
export type { Recipe } from '@electromcp/recipes-template';
export type { AuthScope } from './security-bridge.js';

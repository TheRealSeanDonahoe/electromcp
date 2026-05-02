// @electromcp/recipes-linear — W7
//
// Linear recipe. Wraps the recipe-template factory with Linear-specific
// defaults (appName, selectorsDir) and re-exports the four tool functions
// so consumers do `import { createLinearRecipe, linearTriageInbox } from
// '@electromcp/recipes-linear'`.

import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import {
  createRecipe,
  type Recipe,
  type RecipeConfig,
  type RecipeMode,
  type PiiPolicy,
} from '@electromcp/recipes-template';

// AuthScope isn't re-exported from the template package, but RecipeConfig
// pins its `scope` field to the right shape, so we derive locally rather
// than reach across packages for the bridge type.
type AuthScope = RecipeConfig['scope'];

export type { Recipe } from '@electromcp/recipes-template';
export type { LinearElectronApp, LinearLocator, LinearPage } from './page.js';
export type {
  LinearInboxItem,
  LinearTriageInboxOpts,
} from './tools/triage-inbox.js';
export type {
  LinearPriority,
  LinearCreateIssueOpts,
  LinearCreateIssueResult,
} from './tools/create-issue.js';
export type {
  LinearMoveIssueOpts,
  LinearMoveIssueResult,
} from './tools/move-issue.js';
export type {
  LinearCommentOpts,
  LinearCommentResult,
} from './tools/comment.js';

export { linearTriageInbox } from './tools/triage-inbox.js';
export { linearCreateIssue } from './tools/create-issue.js';
export { linearMoveIssue } from './tools/move-issue.js';
export { linearComment } from './tools/comment.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export type CreateLinearRecipeOpts = {
  /** Running Linear app version (e.g. "1.0.0"). Selectors are pinned per major.minor. */
  appVersion: string;
  /** Allowlist of teams (workspaces) and accounts the agent may touch. */
  scope: AuthScope;
  /** Default `'readonly'` — explicitly opt-in to `'write'` for create/move/comment. */
  mode?: RecipeMode;
  /** Default `'redact'` — strips email/phone/cc/ssn from results before return. */
  pii?: PiiPolicy;
  /** Override the selectors directory (mostly for tests). */
  selectorsDir?: string;
};

export function createLinearRecipe(opts: CreateLinearRecipeOpts): Recipe {
  const cfg: RecipeConfig = {
    appName: 'linear',
    appVersion: opts.appVersion,
    // Selector JSON ships next to this file. At runtime that's
    // `packages/recipes-linear/dist/`, so we write the JSON one level up
    // and adjust if needed. We resolve from the compiled `dist/` dir; the
    // selector files live alongside `dist/` (in the package root), so we
    // walk up one level by default.
    selectorsDir: opts.selectorsDir ?? defaultSelectorsDir(),
    scope: opts.scope,
    mode: opts.mode,
    pii: opts.pii,
  };
  return createRecipe(cfg);
}

function defaultSelectorsDir(): string {
  // From `dist/index.js` go up one level to the package root where
  // `selectors.<version>.json` lives.
  return dirname(__dirname);
}

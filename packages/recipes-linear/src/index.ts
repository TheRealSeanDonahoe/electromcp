// @electromcp/recipes-linear — W7 + W8
//
// Linear recipe. Wraps the recipe-template factory with Linear-specific
// defaults (appName, selectorsDir) and re-exports the five tool functions
// so consumers do `import { createLinearRecipe, linearTriageInbox } from
// '@electromcp/recipes-linear'`.
//
// === Linear team ↔ assertScope workspace mapping ===
//
// Linear's organizational unit is a "team", but the recipe-template's
// security primitives (`assertScope`, audit log, defaultWorkspace) speak
// in terms of "workspace". To bridge:
//
//   - Every Linear tool accepts a `team: string` arg.
//   - Inside the tool, that team is forwarded into `args.workspace` AND
//     kept in `args.team` (so the audit log records both names verbatim).
//   - `RecipeConfig.defaultWorkspace` (which we expose as
//     `defaultTeam` on createLinearRecipe for naming consistency) is
//     auto-injected by runTool when a tool call omits `team`.
//
// Future maintainers: do NOT add a separate `defaultTeam` in the underlying
// security pipeline. The mapping lives at this layer; the template stays
// generic across Slack ('workspace'), Discord ('account'), Linear ('team'),
// etc. without needing per-product rebadging.

import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import {
  createRecipe,
  type Recipe,
  type RecipeConfig,
  type RecipeMode,
  type PiiPolicy,
  type RateLimitConfig,
} from '@electromcp/recipes-template';

// AuthScope isn't re-exported from the template package, but RecipeConfig
// pins its `scope` field to the right shape, so we derive locally rather
// than reach across packages for the bridge type.
type AuthScope = RecipeConfig['scope'];

export type { Recipe } from '@electromcp/recipes-template';
export type { RateLimitConfig } from '@electromcp/recipes-template';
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
export type {
  LinearTeam,
  LinearListTeamsOpts,
} from './tools/list-teams.js';

export { linearTriageInbox } from './tools/triage-inbox.js';
export { linearCreateIssue } from './tools/create-issue.js';
export { linearMoveIssue } from './tools/move-issue.js';
export { linearComment } from './tools/comment.js';
export { linearListTeams } from './tools/list-teams.js';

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
  /**
   * Default Linear team to act as when a tool call omits `team`. Maps
   * to the underlying `defaultWorkspace` slot — see the file header for
   * why we hide that name behind Linear's own term.
   */
  defaultTeam?: string;
  /**
   * Token-bucket rate limit override. Default 10 req/sec, bucket of 10.
   * Useful when running against a slow staging Linear or during burst
   * triage to keep the audit log readable.
   */
  rateLimit?: RateLimitConfig;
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
    ...(opts.mode !== undefined ? { mode: opts.mode } : {}),
    ...(opts.pii !== undefined ? { pii: opts.pii } : {}),
    // defaultTeam → defaultWorkspace at the security layer.
    ...(opts.defaultTeam !== undefined
      ? { defaultWorkspace: opts.defaultTeam }
      : {}),
    ...(opts.rateLimit !== undefined ? { rateLimit: opts.rateLimit } : {}),
  };
  return createRecipe(cfg);
}

function defaultSelectorsDir(): string {
  // From `dist/index.js` go up one level to the package root where
  // `selectors.<version>.json` lives.
  return dirname(__dirname);
}

// T8.1 — auth_scope config schema + enforcement
//
// Recipes attach to user authenticated Electron sessions. Without an explicit
// allowlist, agents could touch any workspace/channel/account they can see.
//
// `AuthScope` describes what a recipe is allowed to act on. Default empty
// allow → throw on any action. Action targeting something in `deny` always
// throws even if it was in `allow`.
//
// Recipe tools call `assertScope({ scope, action })` BEFORE any data-plane
// operation. Throws `AuthScopeError` on violation.

import * as fs from 'node:fs';
import * as path from 'node:path';

export type AuthScopeTargets = {
  workspaces?: string[];
  channels?: string[];
  accounts?: string[];
};

export type AuthScope = {
  allow: AuthScopeTargets;
  deny?: AuthScopeTargets;
};

export type AuthScopeAction = {
  workspace?: string;
  channel?: string;
  account?: string;
};

export class AuthScopeError extends Error {
  readonly category = 'auth_scope_violation' as const;
  readonly target: { kind: keyof AuthScopeTargets; value: string };
  readonly reason: 'not_in_allow' | 'in_deny' | 'no_action_specified';

  constructor(
    target: { kind: keyof AuthScopeTargets; value: string },
    reason: 'not_in_allow' | 'in_deny' | 'no_action_specified',
    message?: string,
  ) {
    super(
      message ??
        `auth_scope violation: ${target.kind}="${target.value}" — ${reason.replace(/_/g, ' ')}`,
    );
    this.name = 'AuthScopeError';
    this.target = target;
    this.reason = reason;
  }
}

const TARGET_KINDS: Array<keyof AuthScopeTargets> = ['workspaces', 'channels', 'accounts'];

// Map an action key (singular) → targets list key (plural).
const ACTION_TO_TARGETS: Record<keyof AuthScopeAction, keyof AuthScopeTargets> = {
  workspace: 'workspaces',
  channel: 'channels',
  account: 'accounts',
};

function isInList(list: string[] | undefined, value: string): boolean {
  if (!list || list.length === 0) return false;
  // Support `*` wildcard meaning "all" — explicit grant for power users.
  if (list.includes('*')) return true;
  return list.includes(value);
}

/**
 * Throws AuthScopeError if `action` targets something not in `scope.allow`,
 * or anything in `scope.deny`.
 *
 * Empty action (no fields specified) → throws with `no_action_specified`.
 * This prevents accidentally calling `assertScope({ scope, action: {} })` and
 * getting silent passthrough.
 */
export function assertScope(input: { scope: AuthScope; action: AuthScopeAction }): void {
  const { scope, action } = input;

  const actionEntries = (Object.entries(action) as Array<
    [keyof AuthScopeAction, string | undefined]
  >).filter(([, v]) => v !== undefined && v !== '');

  if (actionEntries.length === 0) {
    throw new AuthScopeError(
      { kind: 'workspaces', value: '<unspecified>' },
      'no_action_specified',
      'auth_scope: action must specify at least one of workspace, channel, or account',
    );
  }

  for (const [actionKey, value] of actionEntries) {
    const kind = ACTION_TO_TARGETS[actionKey];
    const v = value as string;

    // Explicit deny wins.
    if (scope.deny && isInList(scope.deny[kind], v)) {
      throw new AuthScopeError({ kind, value: v }, 'in_deny');
    }

    // Must be in allow.
    if (!isInList(scope.allow[kind], v)) {
      throw new AuthScopeError({ kind, value: v }, 'not_in_allow');
    }
  }
}

/**
 * Load an AuthScope from disk or env.
 *
 * Resolution order:
 *   1. Explicit `configPath` argument
 *   2. `ELECTROMCP_AUTH_SCOPE` env var (path to JSON file)
 *   3. `<cwd>/.electromcp/auth-scope.json`
 *   4. Empty default (allow: {}) — locks everything down.
 */
export function loadScope(configPath?: string): AuthScope {
  const candidates: string[] = [];
  if (configPath) candidates.push(configPath);
  if (process.env.ELECTROMCP_AUTH_SCOPE) candidates.push(process.env.ELECTROMCP_AUTH_SCOPE);
  candidates.push(path.join(process.cwd(), '.electromcp', 'auth-scope.json'));

  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const raw = fs.readFileSync(p, 'utf8');
        const parsed = JSON.parse(raw);
        return validateScope(parsed);
      }
    } catch (err) {
      throw new Error(
        `auth_scope: failed to load config at ${p}: ${(err as Error).message}`,
      );
    }
  }

  // Default: empty allow → all actions throw. Safe-by-default.
  return { allow: {} };
}

/**
 * Shape-check an unknown value into AuthScope. Throws on bad shape.
 * Exported for tests + recipe-template usage.
 */
export function validateScope(input: unknown): AuthScope {
  if (!input || typeof input !== 'object') {
    throw new Error('auth_scope: config must be an object');
  }
  const obj = input as Record<string, unknown>;
  if (!obj.allow || typeof obj.allow !== 'object') {
    throw new Error('auth_scope: config.allow must be an object');
  }
  const out: AuthScope = { allow: validateTargets(obj.allow as Record<string, unknown>, 'allow') };
  if (obj.deny !== undefined) {
    if (typeof obj.deny !== 'object' || obj.deny === null) {
      throw new Error('auth_scope: config.deny must be an object if present');
    }
    out.deny = validateTargets(obj.deny as Record<string, unknown>, 'deny');
  }
  return out;
}

function validateTargets(input: Record<string, unknown>, label: string): AuthScopeTargets {
  const out: AuthScopeTargets = {};
  for (const kind of TARGET_KINDS) {
    const v = input[kind];
    if (v === undefined) continue;
    if (!Array.isArray(v) || !v.every((s) => typeof s === 'string')) {
      throw new Error(`auth_scope: ${label}.${kind} must be string[]`);
    }
    out[kind] = v;
  }
  return out;
}

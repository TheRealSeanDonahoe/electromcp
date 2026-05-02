// Pulls a selector value out of the loaded catalog by name.
//
// The catalog stores selectors per "state" (workspace, search_overlay, etc).
// The Slack recipe currently uses a single `workspace` state — search is
// triggered from there, the emoji picker is triggered from there, etc — so
// we look up across all states with `workspace` first. This keeps the
// helper resilient if a future capture splits selectors across states.

import type { Recipe } from '@electromcp/recipes-template';

export class SelectorNotFoundError extends Error {
  readonly category = 'selector_not_found' as const;
  constructor(name: string) {
    super(
      `Selector "${name}" not present in loaded catalog. Re-run capture or update selectors.<version>.json.`,
    );
    this.name = 'SelectorNotFoundError';
  }
}

/**
 * Derive a default workspace target from the recipe's scope. Used by
 * workspace-level tools (search, react) that don't have a natural channel
 * argument — without this they'd hit `assertScope`'s
 * `no_action_specified` error.
 *
 * Strategy: prefer the first allowed workspace; if the operator only
 * scoped channels, prefer the first allowed channel. Returns `undefined`
 * if neither is set, in which case assertScope will throw — that's the
 * correct behaviour because an empty scope means "deny everything".
 */
export function defaultActionTarget(
  recipe: Recipe,
): { workspace?: string; channel?: string } {
  const allow = recipe.config.scope.allow;
  if (allow.workspaces && allow.workspaces.length > 0) {
    return { workspace: allow.workspaces[0] };
  }
  if (allow.channels && allow.channels.length > 0) {
    return { channel: allow.channels[0] };
  }
  return {};
}

export function resolveSelector(recipe: Recipe, name: string): string {
  const states = recipe.selectors.catalog.states;
  // Search workspace first (the common state), then fall through to others.
  const orderedStateNames = [
    'workspace',
    ...Object.keys(states).filter((s) => s !== 'workspace'),
  ];
  for (const stateName of orderedStateNames) {
    const state = states[stateName];
    if (!state) continue;
    const hit = state.selectors.find((s) => s.name === name);
    if (hit) return hit.value;
  }
  throw new SelectorNotFoundError(name);
}

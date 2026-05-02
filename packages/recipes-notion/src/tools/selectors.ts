// Helper to look up a named selector from the loaded catalog.
//
// The catalog shape is `{ states: { <state>: { selectors: [...] } } }` — so
// finding a named selector means scanning the appropriate state's array.
// Notion's catalog is single-state (`default`), but this helper accepts a
// state override so future split-states (e.g. database vs document) drop in.

import type { Recipe } from '@electromcp/recipes-template';

export type ResolvedSelector = {
  name: string;
  primary: string;
  fallbacks: string[];
};

export function getSelector(recipe: Recipe, name: string, state = 'default'): ResolvedSelector {
  const stateBucket = recipe.selectors.catalog.states[state];
  if (!stateBucket) {
    throw new Error(`Unknown selector state "${state}" in ${recipe.config.appName} catalog`);
  }
  const found = stateBucket.selectors.find((s) => s.name === name);
  if (!found) {
    throw new Error(`No selector named "${name}" in ${recipe.config.appName}/${state}`);
  }
  return {
    name: found.name,
    primary: found.value,
    fallbacks: found.fallbackChain.map((f) => f.value),
  };
}

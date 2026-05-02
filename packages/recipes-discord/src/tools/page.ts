// Shared helpers for the Discord tools.
//
// `DiscordPage` is the minimal surface our tools poke; in tests we pass a
// hand-rolled mock, in production a Playwright Page-like object.

import type { Recipe } from '@electromcp/recipes-template';

export type DiscordPageHandle = {
  getAttribute?: (name: string) => Promise<string | null>;
  textContent?: () => Promise<string | null>;
};

export type DiscordPage = {
  click?: (selector: string) => Promise<void>;
  fill?: (selector: string, value: string) => Promise<void>;
  press?: (selector: string, key: string) => Promise<void>;
  $$?: (selector: string) => Promise<DiscordPageHandle[]>;
};

/**
 * Look up a named selector from the recipe's loaded catalog. We use the
 * single `app` state since Discord's UI is a SPA — there's no meaningful
 * state-axis split between, say, login and home.
 */
export function findSelector(recipe: Recipe, name: string): string {
  const state = recipe.selectors.catalog.states['app'];
  if (!state) {
    throw new Error(
      `Selector catalog is missing 'app' state (loaded from ${recipe.selectors.resolvedPath})`,
    );
  }
  const found = state.selectors.find((s) => s.name === name);
  if (!found) {
    throw new Error(
      `Selector '${name}' not present in catalog ${recipe.selectors.resolvedPath}`,
    );
  }
  return found.value;
}

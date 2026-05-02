// Helper for pulling a named selector value out of the loaded catalog.
//
// The selector catalog is keyed by state, then a flat array of named
// selectors. Recipe authors think of selectors as "the inboxButton selector"
// — not "the inboxButton selector under the default state" — so we give
// them a single function that finds the named selector regardless of state.

import type { LoadedSelectors } from '@electromcp/selector-tools';

export class SelectorNotFoundError extends Error {
  readonly category = 'selector_not_found' as const;
  constructor(name: string, available: string[]) {
    super(
      `Linear selector "${name}" not found in catalog. Available: ${available.join(', ') || '(none)'}`,
    );
    this.name = 'SelectorNotFoundError';
  }
}

export function getSelector(loaded: LoadedSelectors, name: string): string {
  const seen: string[] = [];
  for (const state of Object.values(loaded.catalog.states)) {
    for (const sel of state.selectors) {
      seen.push(sel.name);
      if (sel.name === name) return sel.value;
    }
  }
  throw new SelectorNotFoundError(name, seen);
}

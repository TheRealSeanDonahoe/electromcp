// T7.0 — pin.ts
//
// Diff two selector catalogs (e.g. last-shipped vs freshly-captured) and
// produce a PR-ready delta report. Used by the manual selector regen flow
// in v2.0 and the automated CI capture job in v2.1.

import type { CapturedSelector, SelectorCatalog } from './capture.js';

export type SelectorDelta = {
  added: Array<{ state: string; selector: CapturedSelector }>;
  removed: Array<{ state: string; selector: CapturedSelector }>;
  changed: Array<{
    state: string;
    name: string;
    before: CapturedSelector;
    after: CapturedSelector;
  }>;
  summary: {
    statesScanned: number;
    addedCount: number;
    removedCount: number;
    changedCount: number;
    versionBefore: string;
    versionAfter: string;
  };
};

/** Diff two selector catalogs. State-by-state, selector-by-selector. */
export function diffCaptures(
  oldCapture: SelectorCatalog,
  newCapture: SelectorCatalog,
): SelectorDelta {
  const added: SelectorDelta['added'] = [];
  const removed: SelectorDelta['removed'] = [];
  const changed: SelectorDelta['changed'] = [];

  const allStates = new Set([
    ...Object.keys(oldCapture.states ?? {}),
    ...Object.keys(newCapture.states ?? {}),
  ]);

  for (const state of allStates) {
    const oldSelectors = oldCapture.states?.[state]?.selectors ?? [];
    const newSelectors = newCapture.states?.[state]?.selectors ?? [];

    const oldByName = new Map(oldSelectors.map((s) => [s.name, s]));
    const newByName = new Map(newSelectors.map((s) => [s.name, s]));

    for (const [name, sel] of newByName) {
      if (!oldByName.has(name)) {
        added.push({ state, selector: sel });
      } else {
        const before = oldByName.get(name)!;
        if (!sameSelector(before, sel)) {
          changed.push({ state, name, before, after: sel });
        }
      }
    }

    for (const [name, sel] of oldByName) {
      if (!newByName.has(name)) {
        removed.push({ state, selector: sel });
      }
    }
  }

  return {
    added,
    removed,
    changed,
    summary: {
      statesScanned: allStates.size,
      addedCount: added.length,
      removedCount: removed.length,
      changedCount: changed.length,
      versionBefore: oldCapture.version,
      versionAfter: newCapture.version,
    },
  };
}

function sameSelector(a: CapturedSelector, b: CapturedSelector): boolean {
  if (a.priority !== b.priority) return false;
  if (a.value !== b.value) return false;
  if (a.fallbackChain.length !== b.fallbackChain.length) return false;
  for (let i = 0; i < a.fallbackChain.length; i++) {
    if (a.fallbackChain[i].priority !== b.fallbackChain[i].priority) return false;
    if (a.fallbackChain[i].value !== b.fallbackChain[i].value) return false;
  }
  return true;
}

/**
 * Render a SelectorDelta as a Markdown block suitable for a GitHub PR body.
 * Always returns a non-empty string, even when the diff is empty (so callers
 * can paste it without conditional logic).
 */
export function formatDelta(diff: SelectorDelta): string {
  const { summary } = diff;
  const lines: string[] = [];
  lines.push(
    `## Selector delta: ${summary.versionBefore} → ${summary.versionAfter}`,
  );
  lines.push('');
  lines.push(
    `- States scanned: ${summary.statesScanned}`,
    `- Added: ${summary.addedCount}`,
    `- Removed: ${summary.removedCount}`,
    `- Changed: ${summary.changedCount}`,
  );
  lines.push('');

  if (
    summary.addedCount === 0 &&
    summary.removedCount === 0 &&
    summary.changedCount === 0
  ) {
    lines.push('_No selector changes detected. Selectors stable across versions._');
    return lines.join('\n');
  }

  if (diff.added.length) {
    lines.push('### Added');
    for (const a of diff.added) {
      lines.push(`- \`${a.state}\` / **${a.selector.name}** → \`${a.selector.value}\` (${a.selector.priority})`);
    }
    lines.push('');
  }

  if (diff.removed.length) {
    lines.push('### Removed');
    for (const r of diff.removed) {
      lines.push(`- \`${r.state}\` / **${r.selector.name}** ~~\`${r.selector.value}\`~~`);
    }
    lines.push('');
  }

  if (diff.changed.length) {
    lines.push('### Changed');
    for (const c of diff.changed) {
      lines.push(
        `- \`${c.state}\` / **${c.name}**: \`${c.before.value}\` (${c.before.priority}) → \`${c.after.value}\` (${c.after.priority})`,
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}

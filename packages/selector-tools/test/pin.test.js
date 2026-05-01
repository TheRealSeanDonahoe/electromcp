// T7.0 — pin tests
//
// Synthetic before/after capture pairs to exercise added/removed/changed
// classification + non-empty formatDelta output.

import { diffCaptures, formatDelta } from '../dist/pin.js';

function sel(name, value, priority = 'data-qa', fallbackChain = []) {
  return { name, priority, value, fallbackChain };
}

function catalog(version, statesObj) {
  return {
    version,
    capturedAt: '2026-05-02T00:00:00.000Z',
    states: Object.fromEntries(
      Object.entries(statesObj).map(([k, selectors]) => [k, { selectors }]),
    ),
  };
}

describe('diffCaptures', () => {
  test('detects added, removed, and changed selectors across states', () => {
    const before = catalog('4.39.0', {
      home: [
        sel('send_button', '[data-qa="texty_send_button"]'),
        sel('composer', '[data-qa="texty_input"]'),
      ],
      dm: [sel('phil', 'role=treeitem[name="Phil"]', 'role-name')],
    });

    const after = catalog('4.40.0', {
      home: [
        // composer unchanged
        sel('composer', '[data-qa="texty_input"]'),
        // send_button selector value changed
        sel('send_button', '[data-qa="composer_send_btn"]'),
        // brand-new
        sel('search', '[data-qa="search_input"]'),
      ],
      dm: [], // phil removed entirely
    });

    const diff = diffCaptures(before, after);

    expect(diff.summary.versionBefore).toBe('4.39.0');
    expect(diff.summary.versionAfter).toBe('4.40.0');
    expect(diff.summary.statesScanned).toBe(2);

    expect(diff.added).toHaveLength(1);
    expect(diff.added[0].selector.name).toBe('search');
    expect(diff.added[0].state).toBe('home');

    expect(diff.removed).toHaveLength(1);
    expect(diff.removed[0].selector.name).toBe('phil');
    expect(diff.removed[0].state).toBe('dm');

    expect(diff.changed).toHaveLength(1);
    expect(diff.changed[0].name).toBe('send_button');
    expect(diff.changed[0].before.value).toBe('[data-qa="texty_send_button"]');
    expect(diff.changed[0].after.value).toBe('[data-qa="composer_send_btn"]');
  });

  test('returns zero counts for identical catalogs', () => {
    const a = catalog('4.39.0', { home: [sel('btn', '#x')] });
    const b = catalog('4.39.0', { home: [sel('btn', '#x')] });
    const diff = diffCaptures(a, b);
    expect(diff.summary.addedCount).toBe(0);
    expect(diff.summary.removedCount).toBe(0);
    expect(diff.summary.changedCount).toBe(0);
  });

  test('detects priority changes (data-qa demoted to role-name)', () => {
    const before = catalog('4.39.0', {
      home: [sel('btn', '[data-qa="x"]', 'data-qa')],
    });
    const after = catalog('4.40.0', {
      home: [sel('btn', 'role=button[name="x"]', 'role-name')],
    });
    const diff = diffCaptures(before, after);
    expect(diff.changed).toHaveLength(1);
    expect(diff.changed[0].before.priority).toBe('data-qa');
    expect(diff.changed[0].after.priority).toBe('role-name');
  });
});

describe('formatDelta', () => {
  test('returns non-empty markdown for non-trivial diff', () => {
    const before = catalog('4.39.0', { home: [sel('a', '#a'), sel('b', '#b')] });
    const after = catalog('4.40.0', { home: [sel('a', '#a-new'), sel('c', '#c')] });
    const text = formatDelta(diffCaptures(before, after));

    expect(typeof text).toBe('string');
    expect(text.length).toBeGreaterThan(0);
    expect(text).toContain('4.39.0');
    expect(text).toContain('4.40.0');
    expect(text).toContain('Added');
    expect(text).toContain('Removed');
    expect(text).toContain('Changed');
    expect(text).toContain('c');
    expect(text).toContain('b');
  });

  test('still returns text for empty diff (no conditional needed by callers)', () => {
    const a = catalog('4.39.0', { home: [sel('btn', '#x')] });
    const text = formatDelta(diffCaptures(a, a));
    expect(text.length).toBeGreaterThan(0);
    expect(text).toContain('No selector changes detected');
  });
});

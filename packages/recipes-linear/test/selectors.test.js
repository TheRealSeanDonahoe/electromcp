// selectors tests — load happy path + version mismatch error.

import { createLinearRecipe } from '../dist/index.js';
import { makeSelectorsDir, cleanupTmp, FIXTURE_VERSION } from './_harness.js';

describe('createLinearRecipe selector loading', () => {
  test('loads the pinned 1.0.0 catalog', () => {
    const dir = makeSelectorsDir();
    try {
      const recipe = createLinearRecipe({
        appVersion: FIXTURE_VERSION,
        selectorsDir: dir,
        scope: { allow: {} },
      });
      expect(recipe.selectors.matchKind).toBe('exact');
      expect(recipe.selectors.catalog.version).toBe(FIXTURE_VERSION);
      expect(recipe.config.appName).toBe('linear');
      // All 7 named selectors present.
      const names = recipe.selectors.catalog.states.default.selectors.map((s) => s.name);
      expect(names).toEqual([
        'inboxButton',
        'newIssueButton',
        'issueTitle',
        'issueDescription',
        'issueListItem',
        'statusPicker',
        'commentInput',
      ]);
    } finally {
      cleanupTmp(dir);
    }
  });

  test('throws SelectorVersionMismatch for unsupported app versions', () => {
    const dir = makeSelectorsDir();
    try {
      expect(() =>
        createLinearRecipe({
          appVersion: '99.0.0',
          selectorsDir: dir,
          scope: { allow: {} },
        }),
      ).toThrow(/No selector catalog found/);
    } finally {
      cleanupTmp(dir);
    }
  });
});

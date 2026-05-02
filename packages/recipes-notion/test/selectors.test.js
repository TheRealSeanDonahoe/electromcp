// W7 — selector loading & version pinning.

import { createNotionRecipe } from '../dist/index.js';
import { setAuditEnv, NOTION_VERSION } from './_harness.js';

describe('createNotionRecipe selector loading', () => {
  let env;
  beforeEach(() => {
    env = setAuditEnv();
  });
  afterEach(() => env.cleanup());

  test('loads pinned 3.0.0 catalog and exposes named selectors', () => {
    const { recipe } = createNotionRecipe({
      appVersion: NOTION_VERSION,
      scope: { allow: {} },
    });
    expect(recipe.selectors.matchKind).toBe('exact');
    const names = recipe.selectors.catalog.states.default.selectors.map((s) => s.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'searchInput',
        'pageTitle',
        'pageContent',
        'databaseRow',
        'newPageButton',
        'sidebarItem',
      ]),
    );
  });

  test('throws SelectorVersionMismatch for unpinned version', () => {
    expect(() =>
      createNotionRecipe({ appVersion: '99.0.0', scope: { allow: {} } }),
    ).toThrow(/No selector catalog found/);
  });
});

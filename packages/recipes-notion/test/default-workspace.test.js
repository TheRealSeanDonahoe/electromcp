// W7 — defaultWorkspace injection. When a tool call omits `workspace`,
// the recipe-template auto-injects the configured default before the
// scope check runs.

import { notionSearch } from '../dist/index.js';
import {
  makeMockPage,
  makeElectronAppWithPage,
  makeRecipe,
  setAuditEnv,
} from './_harness.js';

describe('createNotionRecipe defaultWorkspace', () => {
  let env;
  beforeEach(() => {
    env = setAuditEnv();
  });
  afterEach(() => env.cleanup());

  test('omitted args.workspace falls back to configured default and passes scope', async () => {
    const { recipe } = makeRecipe({
      defaultWorkspace: 'mywksp',
      scope: { allow: { workspaces: ['mywksp'] } },
    });
    const { page } = makeMockPage({ rows: ['Page A\nsnippet'] });
    const electronApp = makeElectronAppWithPage(page);

    // Note: `workspace` deliberately omitted — must not throw on scope.
    const result = await notionSearch({ recipe, query: 'foo', electronApp });
    expect(result.hits).toHaveLength(1);
  });

  test('explicit out-of-scope workspace still rejected even with default set', async () => {
    const { recipe } = makeRecipe({
      defaultWorkspace: 'mywksp',
      scope: { allow: { workspaces: ['mywksp'] } },
    });
    const { page } = makeMockPage({ rows: ['x'] });
    const electronApp = makeElectronAppWithPage(page);

    await expect(
      notionSearch({ recipe, query: 'foo', workspace: 'forbidden', electronApp }),
    ).rejects.toMatchObject({ name: 'AuthScopeError' });
  });
});

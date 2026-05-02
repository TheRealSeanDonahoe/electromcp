// W7 — notion_search: scope, pii, happy path.

import { notionSearch } from '../dist/index.js';
import {
  makeMockPage,
  makeElectronAppWithPage,
  makeRecipe,
  setAuditEnv,
} from './_harness.js';

describe('notionSearch', () => {
  let env;
  beforeEach(() => {
    env = setAuditEnv();
  });
  afterEach(() => env.cleanup());

  test('out-of-scope workspace rejected', async () => {
    const { recipe } = makeRecipe();
    const { page } = makeMockPage({ rows: ['Hello\nworld'] });
    const electronApp = makeElectronAppWithPage(page);

    await expect(
      notionSearch({ recipe, query: 'foo', workspace: 'forbidden', electronApp }),
    ).rejects.toMatchObject({ name: 'AuthScopeError' });
  });

  test('happy path returns hits and hits the searchInput selector', async () => {
    const { recipe } = makeRecipe();
    const { page, calls } = makeMockPage({ rows: ['Page A\nsnippet a', 'Page B\nsnippet b'] });
    const electronApp = makeElectronAppWithPage(page);

    const result = await notionSearch({
      recipe,
      query: 'foo',
      workspace: 'mywksp',
      electronApp,
    });
    expect(result.hits).toHaveLength(2);
    expect(result.hits[0].title).toBe('Page A');
    // The role-based searchInput primary should be queried.
    expect(calls.selectorsHit).toContain('role=searchbox[name="Search"]');
    expect(calls.fill).toContain('foo');
    expect(calls.press).toContain('Enter');
  });

  test('default pii: redact strips emails from snippets', async () => {
    const { recipe } = makeRecipe();
    const { page } = makeMockPage({ rows: ['Notes\nemail me at alice@example.com'] });
    const electronApp = makeElectronAppWithPage(page);

    const result = await notionSearch({
      recipe,
      query: 'q',
      workspace: 'mywksp',
      electronApp,
    });
    expect(result.hits[0].snippet).toContain('[REDACTED-EMAIL]');
    expect(result.hits[0].snippet).not.toContain('alice@example.com');
  });

  test('pii: allow returns raw snippet content', async () => {
    const { recipe } = makeRecipe({ pii: 'allow' });
    const { page } = makeMockPage({ rows: ['Notes\ncontact bob@example.com'] });
    const electronApp = makeElectronAppWithPage(page);

    const result = await notionSearch({
      recipe,
      query: 'q',
      workspace: 'mywksp',
      electronApp,
    });
    expect(result.hits[0].snippet).toContain('bob@example.com');
    expect(result.hits[0].snippet).not.toContain('[REDACTED');
  });
});

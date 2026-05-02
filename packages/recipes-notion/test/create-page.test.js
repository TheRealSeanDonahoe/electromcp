// W7 — notion_create_page: readonly mode block + write mode happy path.

import { notionCreatePage } from '../dist/index.js';
import {
  makeMockPage,
  makeElectronAppWithPage,
  makeRecipe,
  setAuditEnv,
} from './_harness.js';

describe('notionCreatePage', () => {
  let env;
  beforeEach(() => {
    env = setAuditEnv();
  });
  afterEach(() => env.cleanup());

  test('readonly default blocks the write tool', async () => {
    const { recipe } = makeRecipe();
    const { page } = makeMockPage();
    const electronApp = makeElectronAppWithPage(page);

    await expect(
      notionCreatePage({
        recipe,
        title: 'Roadmap',
        content: 'TBD',
        workspace: 'mywksp',
        electronApp,
      }),
    ).rejects.toMatchObject({ name: 'ReadonlyModeError' });
  });

  test('write mode hits newPageButton + pageTitle + pageContent selectors', async () => {
    const { recipe } = makeRecipe({ mode: 'write' });
    const { page, calls } = makeMockPage();
    const electronApp = makeElectronAppWithPage(page);

    const out = await notionCreatePage({
      recipe,
      title: 'Roadmap',
      content: 'Q3 plan',
      workspace: 'mywksp',
      electronApp,
    });
    expect(out).toEqual({ ok: true, title: 'Roadmap' });
    expect(calls.selectorsHit).toEqual(
      expect.arrayContaining([
        'role=button[name="New page"]',
        'role=textbox[name="Untitled"]',
        'role=textbox[name="Page content"]',
      ]),
    );
    expect(calls.fill).toEqual(expect.arrayContaining(['Roadmap', 'Q3 plan']));
    expect(calls.click.length).toBeGreaterThanOrEqual(1);
  });
});

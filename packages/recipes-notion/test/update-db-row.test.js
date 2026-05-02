// W7 — notion_update_db_row: readonly block + write happy path.

import { notionUpdateDbRow } from '../dist/index.js';
import {
  makeMockPage,
  makeElectronAppWithPage,
  makeRecipe,
  setAuditEnv,
} from './_harness.js';

describe('notionUpdateDbRow', () => {
  let env;
  beforeEach(() => {
    env = setAuditEnv();
  });
  afterEach(() => env.cleanup());

  test('readonly default blocks', async () => {
    const { recipe } = makeRecipe();
    const { page } = makeMockPage();
    const electronApp = makeElectronAppWithPage(page);

    await expect(
      notionUpdateDbRow({
        recipe,
        database: 'tasks',
        id: 'row-42',
        properties: { status: 'done' },
        workspace: 'mywksp',
        electronApp,
      }),
    ).rejects.toMatchObject({ name: 'ReadonlyModeError' });
  });

  test('write mode reports updated count', async () => {
    const { recipe } = makeRecipe({ mode: 'write' });
    const { page, calls } = makeMockPage();
    const electronApp = makeElectronAppWithPage(page);

    const out = await notionUpdateDbRow({
      recipe,
      database: 'tasks',
      id: 'row-42',
      properties: { status: 'done', priority: 'high' },
      workspace: 'mywksp',
      electronApp,
    });
    expect(out).toEqual({ ok: true, database: 'tasks', id: 'row-42', updated: 2 });
    // Row selector touched at least once before per-property fills.
    expect(calls.selectorsHit).toContain('role=row');
  });
});

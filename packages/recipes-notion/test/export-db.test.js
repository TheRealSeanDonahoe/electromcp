// W7 — notion_export_db: csv default + json explicit.

import { notionExportDb } from '../dist/index.js';
import {
  makeMockPage,
  makeElectronAppWithPage,
  makeRecipe,
  setAuditEnv,
} from './_harness.js';

describe('notionExportDb', () => {
  let env;
  beforeEach(() => {
    env = setAuditEnv();
  });
  afterEach(() => env.cleanup());

  test('default format is csv', async () => {
    const { recipe } = makeRecipe();
    const { page } = makeMockPage({ rows: ['alpha', 'beta'] });
    const electronApp = makeElectronAppWithPage(page);

    const out = await notionExportDb({
      recipe,
      database: 'tasks',
      workspace: 'mywksp',
      electronApp,
    });
    expect(out.format).toBe('csv');
    expect(out.rowCount).toBe(2);
    // CSV starts with header line.
    expect(out.data.split('\n')[0]).toBe('text');
    expect(out.data).toContain('"alpha"');
    expect(out.data).toContain('"beta"');
  });

  test('format json returns parseable array', async () => {
    const { recipe } = makeRecipe();
    const { page } = makeMockPage({ rows: ['one', 'two', 'three'] });
    const electronApp = makeElectronAppWithPage(page);

    const out = await notionExportDb({
      recipe,
      database: 'tasks',
      format: 'json',
      workspace: 'mywksp',
      electronApp,
    });
    expect(out.format).toBe('json');
    const parsed = JSON.parse(out.data);
    expect(parsed).toEqual([{ text: 'one' }, { text: 'two' }, { text: 'three' }]);
  });
});

// W7 — notion_list_workspaces: happy path returns workspace names from
// the workspace_picker selector state.

import { notionListWorkspaces } from '../dist/index.js';
import {
  makeMockPage,
  makeElectronAppWithPage,
  makeRecipe,
  setAuditEnv,
} from './_harness.js';

describe('notionListWorkspaces', () => {
  let env;
  beforeEach(() => {
    env = setAuditEnv();
  });
  afterEach(() => env.cleanup());

  test('returns the list of workspace names walked from the switcher', async () => {
    const { recipe } = makeRecipe();
    // Two scripted rows simulate the two enumerable menu items.
    const { page, calls } = makeMockPage({ rows: ['Acme Workspace', 'Personal'] });
    const electronApp = makeElectronAppWithPage(page);

    const out = await notionListWorkspaces({ recipe, electronApp });
    expect(out.workspaces).toEqual(['Acme Workspace', 'Personal']);
    // The workspace_picker primaries should be queried.
    expect(calls.selectorsHit).toEqual(
      expect.arrayContaining([
        '[role="button"][aria-label*="Switch workspace"]',
        '[role="menuitem"][aria-label*="workspace"]',
      ]),
    );
    // The switcher button should have been clicked open.
    expect(calls.click.length).toBeGreaterThanOrEqual(1);
  });
});

// linear_move_issue — write. Selects an issue by data-id and routes to
// either the project picker or status picker. Either `project` or `status`
// must be provided; if both are present, both branches run.

import type { Recipe } from '@electromcp/recipes-template';
import { getSelector } from '../selectors.js';
import type { LinearElectronApp } from '../page.js';

export type LinearMoveIssueOpts = {
  recipe: Recipe;
  /** Linear team that owns this issue. Drives assertScope's `workspace` check. */
  team: string;
  id: string;
  project?: string;
  status?: string;
  electronApp: LinearElectronApp;
};

export type LinearMoveIssueResult = {
  ok: true;
  id: string;
  project?: string;
  status?: string;
};

export async function linearMoveIssue(
  opts: LinearMoveIssueOpts,
): Promise<LinearMoveIssueResult> {
  const { recipe, team, id, project, status, electronApp } = opts;

  if (!project && !status) {
    throw new Error('linearMoveIssue requires either `project` or `status`.');
  }

  return recipe.runTool({
    name: 'linear_move_issue',
    isWrite: true,
    args: { workspace: team, team, id, project, status },
    handler: async () => {
      const page = await electronApp.firstWindow();

      const issueListItem = getSelector(recipe.selectors, 'issueListItem');
      const statusPicker = getSelector(recipe.selectors, 'statusPicker');

      // Open the issue. Linear lets you select by `data-id="issue-<id>"`,
      // so we narrow with an exact-match attribute selector.
      await page.locator(`${issueListItem}[data-id="issue-${id}"]`).click();

      if (status) {
        await page.locator(statusPicker).click();
        // Type-ahead to pick the matching status.
        await page.locator(statusPicker).fill(status);
        await page.keyboard.press('Enter');
      }

      if (project) {
        // Linear's project picker shortcut is Cmd+Shift+P.
        await page.keyboard.press('Meta+Shift+P');
        // Reuse statusPicker locator as a fallback search input — production
        // would have a dedicated projectPicker selector, but since neither
        // the brief nor the catalog defines one we keep the wiring minimal.
        await page.locator(statusPicker).fill(project);
        await page.keyboard.press('Enter');
      }

      return { ok: true as const, id, project, status };
    },
  });
}

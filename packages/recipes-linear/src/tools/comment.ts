// linear_comment — write. Opens the issue, focuses the comment input, types
// the body, and submits with Cmd+Enter (Linear's standard).

import type { Recipe } from '@electromcp/recipes-template';
import { getSelector } from '../selectors.js';
import type { LinearElectronApp } from '../page.js';

export type LinearCommentOpts = {
  recipe: Recipe;
  /** Linear team that owns this issue. Drives assertScope's `workspace` check. */
  team: string;
  id: string;
  text: string;
  electronApp: LinearElectronApp;
};

export type LinearCommentResult = {
  ok: true;
  id: string;
};

export async function linearComment(
  opts: LinearCommentOpts,
): Promise<LinearCommentResult> {
  const { recipe, team, id, text, electronApp } = opts;

  return recipe.runTool({
    name: 'linear_comment',
    isWrite: true,
    args: { workspace: team, team, id, text },
    handler: async () => {
      const page = await electronApp.firstWindow();

      const issueListItem = getSelector(recipe.selectors, 'issueListItem');
      const commentInput = getSelector(recipe.selectors, 'commentInput');

      await page.locator(`${issueListItem}[data-id="issue-${id}"]`).click();
      await page.locator(commentInput).fill(text);
      await page.keyboard.press('Meta+Enter');

      return { ok: true as const, id };
    },
  });
}

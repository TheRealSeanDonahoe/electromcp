// linear_create_issue — write. Opens the New Issue dialog, fills title +
// description, optionally sets priority. The team string acts as the
// `workspace` in scope semantics (Linear's "team" is its workspace unit).

import type { Recipe } from '@electromcp/recipes-template';
import { getSelector } from '../selectors.js';
import type { LinearElectronApp } from '../page.js';

export type LinearPriority = 'urgent' | 'high' | 'medium' | 'low';

export type LinearCreateIssueOpts = {
  recipe: Recipe;
  team: string;
  title: string;
  description: string;
  priority?: LinearPriority;
  electronApp: LinearElectronApp;
};

export type LinearCreateIssueResult = {
  ok: true;
  team: string;
  title: string;
};

export async function linearCreateIssue(
  opts: LinearCreateIssueOpts,
): Promise<LinearCreateIssueResult> {
  const { recipe, team, title, description, priority, electronApp } = opts;

  return recipe.runTool({
    name: 'linear_create_issue',
    isWrite: true,
    // `workspace` flows into assertScope; `team` is Linear's term, but the
    // scope checker uses the generic `workspace` field.
    args: { workspace: team, team, title, description, priority },
    handler: async () => {
      const page = await electronApp.firstWindow();

      const newIssueSel = getSelector(recipe.selectors, 'newIssueButton');
      const titleSel = getSelector(recipe.selectors, 'issueTitle');
      const descSel = getSelector(recipe.selectors, 'issueDescription');

      await page.locator(newIssueSel).click();
      await page.locator(titleSel).fill(title);
      await page.locator(descSel).fill(description);

      if (priority) {
        // Priority shortcut: Linear maps 1-4 to urgent/high/medium/low.
        const key = { urgent: '1', high: '2', medium: '3', low: '4' }[priority];
        await page.keyboard.press(key);
      }

      // Submit (Cmd+Enter is Linear's standard create shortcut).
      await page.keyboard.press('Meta+Enter');

      return { ok: true as const, team, title };
    },
  });
}

// discordDm — send a direct message to a user.
//
// Write tool. Navigates to the DM list item, then types into the composer
// and presses Enter. Scope-checked via the `account` field.

import type { Recipe } from '@electromcp/recipes-template';
import { findSelector, type DiscordPage } from './page.js';

export type DiscordDmArgs = {
  recipe: Recipe;
  user: string;
  text: string;
  electronApp: unknown;
};

export async function discordDm(args: DiscordDmArgs): Promise<{
  user: string;
  sent: true;
}> {
  const { recipe, user, text, electronApp } = args;
  const page = electronApp as DiscordPage;

  return recipe.runTool({
    name: 'discord_dm',
    isWrite: true,
    // `account` (not `channel`) is the right scope axis for DMs.
    args: { account: user, text },
    handler: async () => {
      const dmSel = findSelector(recipe, 'dmListItem');
      await page.click?.(dmSel);

      const composerSel = findSelector(recipe, 'composer');
      await page.fill?.(composerSel, text);
      if (page.press) {
        await page.press(composerSel, 'Enter');
      } else {
        const sendSel = findSelector(recipe, 'sendButton');
        await page.click?.(sendSel);
      }
      return { user, sent: true as const };
    },
  });
}

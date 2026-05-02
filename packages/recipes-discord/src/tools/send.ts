// discordSend — send a message to a guild channel.
//
// Write tool. Goes through recipe.runTool so readonly mode blocks it
// unless explicitly opted in.

import type { Recipe } from '@electromcp/recipes-template';
import { findSelector, type DiscordPage } from './page.js';

export type DiscordSendArgs = {
  recipe: Recipe;
  channel: string;
  text: string;
  /** Optional guild scope. If omitted, the recipe's `defaultWorkspace` (if any) is injected by `runTool`. */
  guild?: string;
  electronApp: unknown;
};

export async function discordSend(args: DiscordSendArgs): Promise<{
  channel: string;
  sent: true;
}> {
  const { recipe, channel, text, guild, electronApp } = args;
  const page = electronApp as DiscordPage;

  return recipe.runTool({
    name: 'discord_send',
    isWrite: true,
    // Forward `guild` as `workspace` for the scope check; only set the field
    // if the caller actually supplied one so `defaultWorkspace` injection
    // can fill the gap.
    args: {
      channel,
      text,
      ...(guild !== undefined ? { guild, workspace: guild } : {}),
    },
    handler: async () => {
      const composerSel = findSelector(recipe, 'composer');
      await page.fill?.(composerSel, text);
      // Discord submits on Enter from the composer. We try Enter first,
      // then fall back to clicking the send button if the keypress no-ops
      // (e.g. when the composer hasn't focused yet in a flaky harness).
      if (page.press) {
        await page.press(composerSel, 'Enter');
      } else {
        const sendSel = findSelector(recipe, 'sendButton');
        await page.click?.(sendSel);
      }
      return { channel, sent: true as const };
    },
  });
}

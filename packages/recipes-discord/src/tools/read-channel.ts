// discordReadChannel — read recent messages from a guild channel.
//
// Read-only tool. Wires through `recipe.runTool` so scope, PII redaction,
// and audit logging all run before/after the handler.

import type { Recipe } from '@electromcp/recipes-template';
import { findSelector, type DiscordPage } from './page.js';

export type DiscordReadChannelArgs = {
  recipe: Recipe;
  guild: string;
  channel: string;
  limit?: number;
  /** A page-like object exposing `$$`, `click`, `fill`, etc. */
  electronApp: unknown;
};

export type DiscordMessage = {
  id: string;
  author: string;
  body: string;
};

export async function discordReadChannel(args: DiscordReadChannelArgs): Promise<{
  guild: string;
  channel: string;
  messages: DiscordMessage[];
}> {
  const { recipe, guild, channel, limit = 50, electronApp } = args;
  const page = electronApp as DiscordPage;

  return recipe.runTool({
    name: 'discord_read_channel',
    isWrite: false,
    // Discord guilds map to the `workspace` axis on the auth scope check.
    // We keep the original `guild` field on the args for audit clarity.
    args: { channel, guild, limit, workspace: guild },
    handler: async () => {
      // Navigate by clicking the channel link.
      const channelSel = findSelector(recipe, 'channelLink');
      await page.click?.(channelSel);

      // Scrape rendered messages from the feed.
      const feedSel = findSelector(recipe, 'messageInFeed');
      const nodes = (await page.$$?.(feedSel)) ?? [];
      const messages: DiscordMessage[] = [];
      for (const node of nodes.slice(0, limit)) {
        const id = (await node.getAttribute?.('id')) ?? '';
        const text = (await node.textContent?.()) ?? '';
        // Discord renders "Username\nbody". Cheap split for the mock; a real
        // adapter would parse the message's structured subtree.
        const [author, ...rest] = text.split('\n');
        messages.push({ id, author: author ?? '', body: rest.join('\n') });
      }
      return { guild, channel, messages };
    },
  });
}

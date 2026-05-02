// discordListServers — enumerate the Discord server (guild) sidebar.
//
// Read-only tool. Walks the `[data-list-id="guildsnav"]` sidebar and
// returns one entry per visible guild item. Wired through `recipe.runTool`
// for scope, redaction, and audit-log uniformity with the other tools.
//
// TODO(live-app capture): the `server_sidebar_item` selector is a stub
// based on Discord's class-naming conventions. Re-capture against a live
// Discord build before publishing v1.0 — the class hash churns per release.

import type { Recipe } from '@electromcp/recipes-template';
import { findSelector, type DiscordPage } from './page.js';

export type DiscordListServersArgs = {
  recipe: Recipe;
  /** A page-like object exposing `$$`, `click`, `fill`, etc. */
  electronApp: unknown;
};

export type DiscordServer = {
  id: string;
  name: string;
};

export async function discordListServers(args: DiscordListServersArgs): Promise<{
  servers: DiscordServer[];
}> {
  const { recipe, electronApp } = args;
  const page = electronApp as DiscordPage;

  return recipe.runTool({
    name: 'discord_list_servers',
    isWrite: false,
    // Sidebar walk doesn't target a single guild, but `assertScope` requires
    // *some* axis. We synthesize the sentinel workspace `__list__` so recipe
    // authors can opt-in (`workspaces: ['__list__']` or `['*']`) or deny the
    // discovery surface explicitly. Pattern documented in CONTRIBUTING.md.
    args: { workspace: '__list__' },
    handler: async () => {
      const itemSel = findSelector(recipe, 'server_sidebar_item');
      const nodes = (await page.$$?.(itemSel)) ?? [];
      const servers: DiscordServer[] = [];
      for (const node of nodes) {
        // Discord encodes the guild id in `data-list-item-id` (or the
        // node's `id`). Fall back to aria-label for the human name.
        const dataId = (await node.getAttribute?.('data-list-item-id')) ?? null;
        const id = dataId ?? (await node.getAttribute?.('id')) ?? '';
        const name =
          (await node.getAttribute?.('aria-label')) ??
          (await node.textContent?.()) ??
          '';
        servers.push({ id, name: name.trim() });
      }
      return { servers };
    },
  });
}

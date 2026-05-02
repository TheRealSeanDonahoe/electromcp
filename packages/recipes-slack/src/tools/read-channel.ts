// slack_read_channel — read recent messages from a channel or DM.
//
// Wired through `recipe.runTool` so every call goes through:
//   assertScope → readonly check → handler → PII redact → audit.
//
// `isWrite: false` — reads never need write mode.
//
// The handler is intentionally thin: it resolves the catalog selectors,
// navigates to the channel, scrolls the feed (best-effort; no-ops in mocks),
// then scrapes the last `limit` messages via `$$eval`. The selector strings
// come from the version-pinned catalog so a Slack UI rev only requires a
// fresh selectors.<version>.json — never a code change here.

import type { Recipe } from '@electromcp/recipes-template';
import type { SlackElectronApp, SlackMessage, SlackPage } from '../types.js';
import { resolveSelector } from '../selectors-helper.js';

export type SlackReadChannelArgs = {
  recipe: Recipe;
  channel: string;
  /** Max messages to return (default 50). */
  limit?: number;
  /** ISO timestamp lower bound — filters returned messages client-side. */
  since?: string;
  /**
   * Optional workspace identifier for assertScope. When omitted, the recipe-
   * template's `defaultWorkspace` config (if set) is auto-injected upstream.
   */
  workspace?: string;
  electronApp: SlackElectronApp;
};

export type SlackReadChannelResult = {
  messages: SlackMessage[];
};

export async function slackReadChannel(
  args: SlackReadChannelArgs,
): Promise<SlackReadChannelResult> {
  const { recipe, channel, limit = 50, since, workspace, electronApp } = args;

  return recipe.runTool({
    name: 'slack_read_channel',
    isWrite: false,
    args: { channel, limit, since, workspace },
    handler: async () => {
      const page = await electronApp.firstWindow();
      await navigateToChannel(page, recipe, channel);
      await scrollFeed(page);
      const messages = await scrapeMessages(page, recipe, limit);
      const filtered = since
        ? messages.filter((m) => m.ts >= since)
        : messages;
      return { messages: filtered };
    },
  });
}

async function navigateToChannel(
  page: SlackPage,
  recipe: Recipe,
  channel: string,
): Promise<void> {
  // Channel sidebar items use `[data-qa="channel_sidebar_<id>"]`. We can't
  // know the numeric id from the channel name, so we click by accessible
  // name via the role-name fallback when data-qa pattern lookup fails.
  const channelSelector = resolveSelector(recipe, 'channel_list_item');
  const byName = `${channelSelector}[aria-label*="${channel}"]`;
  try {
    await page.click(byName);
  } catch {
    // Fall back to a role+name treeitem click — accommodates DM display
    // names that aren't channel-prefixed.
    await page.click(`role=treeitem[name*="${channel}"]`);
  }
}

async function scrollFeed(page: SlackPage): Promise<void> {
  // Best-effort: scroll the message feed to the top to backfill recent
  // history. In tests with no `evaluate`, this is a no-op so the harness
  // doesn't need to fake DOM scrolling.
  if (!page.evaluate) return;
  try {
    await page.evaluate(() => {
      const container = document.querySelector('[data-qa="message_pane"]');
      if (container) container.scrollTop = 0;
    });
  } catch {
    /* swallow — scroll is an optimisation, not a correctness requirement */
  }
}

async function scrapeMessages(
  page: SlackPage,
  recipe: Recipe,
  limit: number,
): Promise<SlackMessage[]> {
  const itemSelector = resolveSelector(recipe, 'message_feed_item');
  return page.$$eval<SlackMessage[]>(
    itemSelector,
    (els: Element[], take: unknown) => {
      const takeNum = typeof take === 'number' ? take : 50;
      const slice = els.slice(-takeNum);
      return slice.map((el) => {
        const sender = el.querySelector('[data-qa="message_sender"]');
        const body = el.querySelector('[data-qa="message_content"]');
        const ts = el.querySelector('[data-qa="message_timestamp"], .c-timestamp');
        return {
          user: sender?.textContent?.trim() ?? '',
          text: body?.textContent?.trim() ?? '',
          ts: ts?.getAttribute('data-ts') ?? ts?.textContent?.trim() ?? '',
        };
      });
    },
    limit,
  );
}

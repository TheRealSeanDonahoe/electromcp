// slack_search — query Slack's global search.
//
// Read-only. Opens the search overlay, fills the query, scrapes hits.
// PII in result bodies (emails, phone numbers shared in past messages) is
// redacted by the recipe template before return — no extra work needed here.

import type { Recipe } from '@electromcp/recipes-template';
import type { SlackElectronApp, SlackPage, SlackSearchHit } from '../types.js';
import { defaultActionTarget, resolveSelector } from '../selectors-helper.js';

export type SlackSearchArgs = {
  recipe: Recipe;
  query: string;
  /** Optional channel scope — used for assertScope check, not query syntax. */
  channel?: string;
  electronApp: SlackElectronApp;
};

export type SlackSearchResult = {
  query: string;
  hits: SlackSearchHit[];
};

export async function slackSearch(args: SlackSearchArgs): Promise<SlackSearchResult> {
  const { recipe, query, channel, electronApp } = args;

  // Search is workspace-global: assertScope demands at least one target, so
  // when no channel is pinned we synthesize one from the recipe's allowed
  // workspaces. Empty scope still throws — that's the right answer.
  const fallback = channel ? {} : defaultActionTarget(recipe);

  return recipe.runTool({
    name: 'slack_search',
    isWrite: false,
    args: { query, channel, ...fallback },
    handler: async () => {
      const page = await electronApp.firstWindow();
      await openSearch(page, recipe);
      await typeQuery(page, recipe, query);
      const hits = await scrapeResults(page, recipe);
      return { query, hits };
    },
  });
}

async function openSearch(page: SlackPage, recipe: Recipe): Promise<void> {
  const searchBtn = resolveSelector(recipe, 'search_button');
  await page.click(searchBtn);
}

async function typeQuery(
  page: SlackPage,
  recipe: Recipe,
  query: string,
): Promise<void> {
  const input = resolveSelector(recipe, 'search_input');
  await page.fill(input, query);
  // Slack debounces results; in production we'd waitForSelector on a result
  // row. In the mock harness `waitForSelector` is a no-op stub.
  try {
    await page.waitForSelector(resolveSelector(recipe, 'search_result_item'), {
      timeout: 5000,
    });
  } catch {
    /* no results is a valid outcome */
  }
}

async function scrapeResults(
  page: SlackPage,
  recipe: Recipe,
): Promise<SlackSearchHit[]> {
  const resultSel = resolveSelector(recipe, 'search_result_item');
  return page.$$eval<SlackSearchHit[]>(resultSel, (els: Element[]) => {
    return els.map((el) => {
      const sender = el.querySelector('[data-qa="message_sender"]');
      const body = el.querySelector('[data-qa="message_content"]');
      const ts = el.querySelector('.c-timestamp, [data-qa="message_timestamp"]');
      const channelEl = el.querySelector('[data-qa="search_message_channel"]');
      return {
        channel: channelEl?.textContent?.trim() ?? '',
        user: sender?.textContent?.trim() ?? '',
        text: body?.textContent?.trim() ?? '',
        ts: ts?.getAttribute('data-ts') ?? ts?.textContent?.trim() ?? '',
      };
    });
  });
}

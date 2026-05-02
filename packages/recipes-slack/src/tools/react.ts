// slack_react — add an emoji reaction to a message by URL.
//
// `isWrite: true` — reactions create state on the server.
//
// The Slack message URL pattern is `slack://channel?team=T...&id=C...&message=<ts>`
// for deep links, or `https://<workspace>.slack.com/archives/<C>/p<ts>` for
// web. We only read the `messageUrl` for audit + scope context here; the
// driver navigates via the same URL handler the user clicks.

import type { Recipe } from '@electromcp/recipes-template';
import type { SlackElectronApp, SlackPage } from '../types.js';
import { defaultActionTarget, resolveSelector } from '../selectors-helper.js';

export type SlackReactArgs = {
  recipe: Recipe;
  messageUrl: string;
  /** Emoji shortcode without the `:` wrappers, e.g. `tada`. */
  emoji: string;
  /** Optional channel scope — used for assertScope check. */
  channel?: string;
  /**
   * Optional explicit workspace scope. Takes precedence over the
   * recipe-template's `defaultWorkspace` and over the helper-derived
   * fallback below. Useful for multi-workspace deployments.
   */
  workspace?: string;
  electronApp: SlackElectronApp;
};

export type SlackReactResult = {
  ok: true;
  emoji: string;
};

export async function slackReact(args: SlackReactArgs): Promise<SlackReactResult> {
  const { recipe, messageUrl, emoji, channel, workspace, electronApp } = args;

  // assertScope rejects empty action objects. If the caller didn't pin a
  // workspace OR channel, fall back to the recipe's first allowed target.
  // (When recipe-template's `defaultWorkspace` is set, runTool will have
  // already injected it — but this helper preserves the legacy behaviour
  // for recipes that don't configure a default.)
  const fallback = workspace || channel ? {} : defaultActionTarget(recipe);

  return recipe.runTool({
    name: 'slack_react',
    isWrite: true,
    args: { messageUrl, emoji, channel, workspace, ...fallback },
    handler: async () => {
      const page = await electronApp.firstWindow();
      await openMessage(page, messageUrl);
      await openReactionPicker(page, recipe);
      await pickEmoji(page, recipe, emoji);
      return { ok: true as const, emoji };
    },
  });
}

async function openMessage(page: SlackPage, messageUrl: string): Promise<void> {
  // Deep links via `evaluate(() => location.href = ...)`. In tests the page
  // mock skips this — the URL only matters for audit there.
  if (!page.evaluate) return;
  try {
    await page.evaluate((url: unknown) => {
      if (typeof url === 'string') (window as unknown as { location: { href: string } }).location.href = url;
    }, messageUrl);
  } catch {
    /* swallow — best-effort navigation */
  }
}

async function openReactionPicker(page: SlackPage, recipe: Recipe): Promise<void> {
  const addBtn = resolveSelector(recipe, 'reaction_add_button');
  await page.click(addBtn);
}

async function pickEmoji(
  page: SlackPage,
  recipe: Recipe,
  emoji: string,
): Promise<void> {
  const search = resolveSelector(recipe, 'emoji_picker_search');
  const result = resolveSelector(recipe, 'emoji_picker_result');
  await page.fill(search, emoji);
  // Click the first matching emoji. Selector `[data-qa="emoji_picker_emoji"]`
  // returns multiple; we narrow by aria-label match on the shortcode.
  await page.click(`${result}[aria-label*="${emoji}"]`);
}

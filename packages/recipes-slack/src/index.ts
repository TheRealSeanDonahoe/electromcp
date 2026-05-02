// @electromcp/recipes-slack — T7.2 Slack track.
//
// Public surface: `createSlackRecipe(opts)` returns the four bound Slack
// tools, each pre-wired through the recipe-template security pipeline
// (auth_scope → readonly check → handler → PII redact → audit log).
//
// The recipe loads its selector catalog eagerly at construction, so a
// `SelectorVersionMismatch` surfaces here (loud, at boot) rather than mid-
// flight inside a tool call. To support a new Slack version, run the
// selector capture script and commit `selectors.<version>.json` next to
// this file.

import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createRecipe, type Recipe } from '@electromcp/recipes-template';
import type {
  AuthScope,
  SlackElectronApp,
  SlackMessage,
  SlackSearchHit,
} from './types.js';
import {
  slackReadChannel,
  type SlackReadChannelResult,
} from './tools/read-channel.js';
import {
  slackSendMessage,
  type SlackSendMessageResult,
} from './tools/send-message.js';
import { slackSearch, type SlackSearchResult } from './tools/search.js';
import { slackReact, type SlackReactResult } from './tools/react.js';

export type CreateSlackRecipeOptions = {
  /** Output of Slack's `app.getVersion()`, e.g. "4.39.0". */
  appVersion: string;
  /** Workspaces / channels / DMs the agent is allowed to touch. */
  scope: AuthScope;
  /** Default `'readonly'` — write tools throw unless explicitly `'write'`. */
  mode?: 'readonly' | 'write';
  /** Default `'redact'` — set `'allow'` only with explicit user consent. */
  pii?: 'redact' | 'allow';
  /**
   * Override selectors directory. Defaults to this package's own dir, which
   * holds the bundled `selectors.<version>.json` files.
   */
  selectorsDir?: string;
};

export type SlackRecipe = {
  recipe: Recipe;
  readChannel(args: {
    channel: string;
    limit?: number;
    since?: string;
    electronApp: SlackElectronApp;
  }): Promise<SlackReadChannelResult>;
  sendMessage(args: {
    channel: string;
    text: string;
    threadTs?: string;
    electronApp: SlackElectronApp;
  }): Promise<SlackSendMessageResult>;
  search(args: {
    query: string;
    channel?: string;
    electronApp: SlackElectronApp;
  }): Promise<SlackSearchResult>;
  react(args: {
    messageUrl: string;
    emoji: string;
    channel?: string;
    electronApp: SlackElectronApp;
  }): Promise<SlackReactResult>;
};

/**
 * Locate the directory holding `selectors.<version>.json` files for this
 * package. We compute this from `import.meta.url` so the package works the
 * same whether installed from npm or linked into a workspace.
 *
 * Built layout: `dist/index.js` lives one level under the package root, so
 * `..` from there points at the package dir where the selector files sit.
 */
function defaultSelectorsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, '..');
}

export function createSlackRecipe(opts: CreateSlackRecipeOptions): SlackRecipe {
  const recipe = createRecipe({
    appName: 'slack',
    appVersion: opts.appVersion,
    selectorsDir: opts.selectorsDir ?? defaultSelectorsDir(),
    scope: opts.scope,
    mode: opts.mode,
    pii: opts.pii,
  });

  return {
    recipe,
    readChannel: (args) => slackReadChannel({ recipe, ...args }),
    sendMessage: (args) => slackSendMessage({ recipe, ...args }),
    search: (args) => slackSearch({ recipe, ...args }),
    react: (args) => slackReact({ recipe, ...args }),
  };
}

export type {
  AuthScope,
  AuthScopeAction,
  SlackElectronApp,
  SlackPage,
  SlackLocator,
  SlackMessage,
  SlackSearchHit,
} from './types.js';
export type { SlackReadChannelResult } from './tools/read-channel.js';
export type { SlackSendMessageResult } from './tools/send-message.js';
export type { SlackSearchResult } from './tools/search.js';
export type { SlackReactResult } from './tools/react.js';

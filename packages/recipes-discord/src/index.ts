// @electromcp/recipes-discord — W7
//
// Discord recipe. Wraps the @electromcp/recipes-template factory with a
// Discord-specific selector catalog and three tools:
//   - discordReadChannel  (read-only)
//   - discordSend         (write)
//   - discordDm           (write)
//
// Selector strategy: ARIA role+name first (Discord ships generated class
// names that churn on every release), CSS as fallback for elements that
// have no useful accessible name.

import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import {
  createRecipe,
  type Recipe,
  type RecipeMode,
  type PiiPolicy,
  type RateLimitConfig,
} from '@electromcp/recipes-template';

import type { AuthScope } from './security-bridge.js';
import { discordReadChannel } from './tools/read-channel.js';
import { discordSend } from './tools/send.js';
import { discordDm } from './tools/dm.js';
import { discordListServers, type DiscordServer } from './tools/list-servers.js';

export type { AuthScope };
export type { DiscordServer };

export type CreateDiscordRecipeOptions = {
  /** Discord app version, e.g. result of `app.getVersion()`. */
  appVersion: string;
  /** auth_scope allowlist; channels/accounts gate every tool call. */
  scope: AuthScope;
  /** Default `'readonly'`. */
  mode?: RecipeMode;
  /** Default `'redact'`. */
  pii?: PiiPolicy;
  /**
   * Default Discord server (guild). When tools omit `guild`, this value is
   * injected as `args.workspace` for the scope check. Mirrors the
   * recipes-template `defaultWorkspace` field.
   */
  defaultWorkspace?: string;
  /** Per-recipe-instance token-bucket rate limit. Default 10/sec, bucket 10. */
  rateLimit?: RateLimitConfig;
};

export type DiscordRecipe = {
  recipe: Recipe;
  /** Read N messages from a channel. Read-only. */
  readChannel: (args: {
    guild: string;
    channel: string;
    limit?: number;
    electronApp: unknown;
  }) => Promise<unknown>;
  /** Send a message to a channel. Write. */
  send: (args: {
    channel: string;
    /** Optional guild scope. Falls back to `defaultWorkspace`. */
    guild?: string;
    text: string;
    electronApp: unknown;
  }) => Promise<unknown>;
  /** Send a DM to a user. Write. */
  dm: (args: {
    user: string;
    text: string;
    electronApp: unknown;
  }) => Promise<unknown>;
  /** Enumerate visible Discord servers from the sidebar. Read-only. */
  listServers: (args: { electronApp: unknown }) => Promise<{ servers: DiscordServer[] }>;
};

// `__dirname` doesn't exist in ESM. Resolve from import.meta.url at runtime.
function thisDir(): string {
  return dirname(fileURLToPath(import.meta.url));
}

export function createDiscordRecipe(opts: CreateDiscordRecipeOptions): DiscordRecipe {
  // Selectors live in the package root, one level above dist/.
  // At runtime (dist/index.js) thisDir() === '<pkg>/dist', so go up one.
  const here = thisDir();
  const pkgRoot = here.endsWith('/dist') || here.endsWith('\\dist') ? dirname(here) : here;

  const recipe = createRecipe({
    appName: 'discord',
    appVersion: opts.appVersion,
    selectorsDir: pkgRoot,
    // Cast through unknown — recipes-template accepts the same shape but
    // sources its AuthScope type from its own security-bridge.
    scope: opts.scope as unknown as Parameters<typeof createRecipe>[0]['scope'],
    mode: opts.mode,
    pii: opts.pii,
    ...(opts.defaultWorkspace !== undefined
      ? { defaultWorkspace: opts.defaultWorkspace }
      : {}),
    ...(opts.rateLimit !== undefined ? { rateLimit: opts.rateLimit } : {}),
  });

  return {
    recipe,
    readChannel: (args) => discordReadChannel({ recipe, ...args }),
    send: (args) => discordSend({ recipe, ...args }),
    dm: (args) => discordDm({ recipe, ...args }),
    listServers: (args) => discordListServers({ recipe, ...args }),
  };
}

export { discordReadChannel, discordSend, discordDm, discordListServers };

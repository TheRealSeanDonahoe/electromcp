// Shared test harness for the Slack recipe.
//
// Each test file builds a recipe pointed at a tmpdir holding the package's
// real selectors.4.39.0.json (copied in), plus a SlackPage mock that records
// every call. This way the assertions can prove (a) the right selectors
// were used and (b) the security pipeline (scope, readonly, pii, audit)
// fires in the right order — without spinning up Electron or Playwright.

import { mkdtempSync, copyFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSlackRecipe } from '../dist/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PACKAGE_DIR = join(__dirname, '..');
const FIXTURE_VERSION = '4.39.0';

export const SLACK_VERSION = FIXTURE_VERSION;

/**
 * Make a tmpdir that contains the real bundled selectors catalog. Each test
 * gets its own dir so the audit log redirect (set per-test in beforeEach)
 * doesn't bleed across cases.
 */
export function makeSelectorsDir() {
  const dir = mkdtempSync(join(tmpdir(), 'recipes-slack-test-'));
  copyFileSync(
    join(PACKAGE_DIR, `selectors.${FIXTURE_VERSION}.json`),
    join(dir, `selectors.${FIXTURE_VERSION}.json`),
  );
  return dir;
}

/**
 * Build a SlackRecipe with sane test defaults. Pass `overrides` to bend the
 * mode / scope / pii / appVersion / defaultWorkspace / rateLimit for
 * negative-path tests.
 */
export function makeSlackRecipe(overrides = {}) {
  const selectorsDir = overrides.selectorsDir ?? makeSelectorsDir();
  return createSlackRecipe({
    appVersion: overrides.appVersion ?? FIXTURE_VERSION,
    scope: overrides.scope ?? {
      allow: { channels: ['general', 'random'], workspaces: ['acme'] },
    },
    mode: overrides.mode,
    pii: overrides.pii,
    selectorsDir,
    ...(overrides.defaultWorkspace !== undefined
      ? { defaultWorkspace: overrides.defaultWorkspace }
      : {}),
    ...(overrides.rateLimit !== undefined ? { rateLimit: overrides.rateLimit } : {}),
  });
}

/**
 * Build a SlackPage mock that records every call. `messageRows`,
 * `searchRows`, and `workspaceRows` seed the `$$eval` outputs so per-test we
 * can shape what the scrape returns without faking a DOM.
 *
 * Each call appends to `mock.calls` so tests can assert ordering as well as
 * selector strings — order matters because it proves the recipe wired the
 * a11y-driver flow correctly (navigate → fill → click etc).
 */
export function makePageMock({
  messageRows = [],
  searchRows = [],
  workspaceRows = [],
} = {}) {
  const mock = { calls: [] };
  const record = (op, ...args) => mock.calls.push({ op, args });

  mock.page = {
    locator: (sel) => {
      record('locator', sel);
      return {
        click: async () => record('locator.click', sel),
        fill: async (v) => record('locator.fill', sel, v),
        waitFor: async () => record('locator.waitFor', sel),
      };
    },
    click: async (sel) => record('click', sel),
    fill: async (sel, v) => record('fill', sel, v),
    waitForSelector: async (sel, opts) => record('waitForSelector', sel, opts),
    $$eval: async (sel, _fn, ..._args) => {
      record('$$eval', sel);
      // Route by the selector the tool asked for. Read-channel passes the
      // message_feed_item selector; search passes search_message;
      // list-workspaces passes the workspace_switcher selector. We don't
      // execute the real `fn` because we have no DOM — the structured rows
      // the test seeded are the canonical answer.
      if (sel.includes('virtual-list-item')) return messageRows;
      if (sel.includes('search_message')) return searchRows;
      if (sel.includes('workspace_switcher') || sel.includes('team_icon_'))
        return workspaceRows;
      return [];
    },
    evaluate: async () => record('evaluate'),
  };
  mock.electronApp = {
    firstWindow: async () => mock.page,
  };
  return mock;
}

/**
 * Per-test audit log redirect: returns `{ auditPath, cleanup() }`. Tests do
 * NOT assert audit content directly (the recipe-template suite already
 * covers that) — we just want a writable path so the recipe doesn't try to
 * touch the user's real `~/.electromcp/audit.log`.
 */
export function withAuditLog() {
  const dir = mkdtempSync(join(tmpdir(), 'recipes-slack-audit-'));
  const auditPath = join(dir, 'audit.log');
  const prev = process.env.ELECTROMCP_AUDIT_LOG;
  process.env.ELECTROMCP_AUDIT_LOG = auditPath;
  return {
    auditPath,
    cleanup() {
      if (prev === undefined) delete process.env.ELECTROMCP_AUDIT_LOG;
      else process.env.ELECTROMCP_AUDIT_LOG = prev;
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

// Re-export for convenience.
export { writeFileSync };

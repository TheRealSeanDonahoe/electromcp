// Shared test helpers — minimal mock harness, NO Electron / Playwright.
//
// Each test file makes a fresh tmpdir, copies the canonical Discord catalog
// in (or generates a custom one) and points ELECTROMCP_AUDIT_LOG at a tmp
// path so we don't pollute ~/.electromcp/audit.log.

import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const FIXTURE_VERSION = '0.0.300';

export function makeTmp() {
  return mkdtempSync(join(tmpdir(), 'recipes-discord-'));
}

/** Copy the real shipped catalog into a fresh tmpdir. */
export function withRealCatalog() {
  const dir = makeTmp();
  copyFileSync(
    join(PKG_ROOT, `selectors.${FIXTURE_VERSION}.json`),
    join(dir, `selectors.${FIXTURE_VERSION}.json`),
  );
  return dir;
}

/**
 * Build a minimal page mock. Records every call into `log` so tests can
 * assert on selectors used.
 *
 * - `messages` seeds what `$$('messageInFeed')` returns (each entry becomes
 *   one element handle exposing `id` + textContent).
 * - `selectorMap` is a generic override: `{ '<selector>': [{ attrs, text }, ...] }`.
 *   Each entry's `attrs` map is queried by `getAttribute(name)` calls; `text`
 *   is what `textContent()` returns. Useful for non-message selectors like
 *   the server sidebar.
 */
export function makePage({ messages = [], selectorMap = {} } = {}) {
  const log = [];
  return {
    log,
    click: async (selector) => log.push(['click', selector]),
    fill: async (selector, value) => log.push(['fill', selector, value]),
    press: async (selector, key) => log.push(['press', selector, key]),
    $$: async (selector) => {
      log.push(['$$', selector]);
      if (selectorMap[selector]) {
        return selectorMap[selector].map((entry) => ({
          getAttribute: async (name) => entry.attrs?.[name] ?? null,
          textContent: async () => entry.text ?? null,
        }));
      }
      return messages.map((m) => ({
        getAttribute: async (name) => (name === 'id' ? m.id : null),
        textContent: async () => `${m.author}\n${m.body}`,
      }));
    },
  };
}

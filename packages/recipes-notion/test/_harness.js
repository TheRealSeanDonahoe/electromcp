// Shared test harness — pure jest, no Electron / Playwright.
//
// Builds a mock ElectronApp + Page that records selector calls and returns
// scripted text for `innerText`/`textContent`. Tests assert the recipe's
// security pipeline (scope, mode, pii, audit) plus selector wiring, not
// real browser semantics.

import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createNotionRecipe } from '../dist/index.js';

export const NOTION_VERSION = '3.0.0';

export function makeAuditTmp() {
  return mkdtempSync(join(tmpdir(), 'recipes-notion-audit-'));
}

export function makeMockPage({ rows = [] } = {}) {
  const calls = { fill: [], click: [], press: [], selectorsHit: [] };

  function makeLocator(text) {
    return {
      fill: async (s) => {
        calls.fill.push(s);
      },
      click: async () => {
        calls.click.push(true);
      },
      type: async (s) => {
        calls.fill.push(s);
      },
      innerText: async () => text,
      textContent: async () => text,
      count: async () => rows.length,
      all: async () => rows.map((t) => makeLocator(t)),
    };
  }

  return {
    page: {
      locator: (sel) => {
        calls.selectorsHit.push(sel);
        // If sel matches the row pattern, return a parent locator whose
        // `all()` yields one locator per scripted row.
        return makeLocator('');
      },
      keyboard: {
        press: async (key) => {
          calls.press.push(key);
        },
      },
    },
    calls,
    electronApp: null, // populated below
  };
}

export function makeElectronAppWithPage(page) {
  return {
    firstWindow: async () => page,
  };
}

export function makeRecipe(overrides = {}) {
  return createNotionRecipe({
    appVersion: NOTION_VERSION,
    scope: { allow: { workspaces: ['mywksp'] } },
    ...overrides,
  });
}

export function setAuditEnv() {
  const dir = makeAuditTmp();
  const path = join(dir, 'audit.log');
  const prev = process.env.ELECTROMCP_AUDIT_LOG;
  process.env.ELECTROMCP_AUDIT_LOG = path;
  return {
    path,
    cleanup: () => {
      if (prev === undefined) delete process.env.ELECTROMCP_AUDIT_LOG;
      else process.env.ELECTROMCP_AUDIT_LOG = prev;
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

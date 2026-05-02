// Shared test harness for the linear recipe.
//
// Builds a mock LinearElectronApp + Page that records every call and lets
// each test plant return values per selector (textContent, getAttribute,
// list size). The recipe's runTool security pipeline still runs end-to-end;
// only the page-side I/O is faked.

import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const FIXTURE_VERSION = '1.0.0';

function defaultCatalog() {
  // Same shape as packages/recipes-linear/selectors.1.0.0.json but with
  // simpler selectors so we can spot-check by string equality in tests.
  return {
    version: FIXTURE_VERSION,
    capturedAt: '2026-05-02T00:00:00.000Z',
    states: {
      default: {
        selectors: [
          { name: 'inboxButton', priority: 'role-name', value: '[aria-label*="Inbox"]', fallbackChain: [] },
          { name: 'newIssueButton', priority: 'role-name', value: '[aria-label*="New issue"]', fallbackChain: [] },
          { name: 'issueTitle', priority: 'role-name', value: '[data-placeholder*="Issue title"]', fallbackChain: [] },
          { name: 'issueDescription', priority: 'role-name', value: '[data-placeholder*="Add description"]', fallbackChain: [] },
          { name: 'issueListItem', priority: 'css', value: '[data-id^="issue-"]', fallbackChain: [] },
          { name: 'statusPicker', priority: 'role-name', value: '[aria-label*="Status"]', fallbackChain: [] },
          { name: 'commentInput', priority: 'role-name', value: '[data-placeholder*="comment"]', fallbackChain: [] },
        ],
      },
      workspace: {
        selectors: [
          { name: 'team_switcher', priority: 'role-name', value: '[aria-label*="Switch team"]', fallbackChain: [] },
          { name: 'team_item', priority: 'role-name', value: '[data-id^="team-"]', fallbackChain: [] },
        ],
      },
    },
  };
}

export function makeSelectorsDir() {
  const dir = mkdtempSync(join(tmpdir(), 'recipes-linear-'));
  writeFileSync(join(dir, `selectors.${FIXTURE_VERSION}.json`), JSON.stringify(defaultCatalog()));
  return dir;
}

export function makeAuditTmp() {
  const dir = mkdtempSync(join(tmpdir(), 'linear-audit-'));
  return { dir, path: join(dir, 'audit.log') };
}

export function cleanupTmp(dir) {
  rmSync(dir, { recursive: true, force: true });
}

/**
 * Build a mock LinearElectronApp.
 *
 * `plan` lets each test pre-program responses:
 *   {
 *     listItems: [{ id, title, status }, ...],   // for issueListItem.all()
 *     teamItems: [{ id, name }, ...],            // for team_item.all()
 *   }
 */
export function makeMockApp(plan = {}) {
  const calls = [];
  const listItems = plan.listItems ?? [];
  const teamItems = plan.teamItems ?? [];

  function makeLocator(selector, source) {
    return {
      _selector: selector,
      async click() { calls.push({ op: 'click', selector }); },
      async fill(value) { calls.push({ op: 'fill', selector, value }); },
      async press(key) { calls.push({ op: 'press', selector, key }); },
      async textContent() {
        calls.push({ op: 'textContent', selector });
        // If this locator was scoped from a list item, return that item's title/name.
        if (source && source.title != null) return source.title;
        if (source && source.name != null) return source.name;
        return null;
      },
      async getAttribute(name) {
        calls.push({ op: 'getAttribute', selector, name });
        if (source && name === 'data-id') {
          if (source.id != null && source.kind === 'team') return `team-${source.id}`;
          if (source.id != null) return `issue-${source.id}`;
        }
        return null;
      },
      async all() {
        calls.push({ op: 'all', selector });
        // The issueListItem selector returns a populated array of issues.
        if (selector.startsWith('[data-id^="issue-"]')) {
          return listItems.map((item) =>
            ({
              ...makeLocator(selector, item),
              // Scoped child lookup: child for status returns that item's status text.
              locator(child) {
                return {
                  ...makeLocator(child, { title: item.status }),
                };
              },
            }),
          );
        }
        // The team_item selector returns the planted team list.
        if (selector.startsWith('[data-id^="team-"]')) {
          return teamItems.map((team) =>
            ({
              ...makeLocator(selector, { ...team, kind: 'team' }),
            }),
          );
        }
        return [];
      },
      locator(child) { return makeLocator(child, source); },
    };
  }

  const page = {
    locator(selector) { return makeLocator(selector); },
    keyboard: { async press(key) { calls.push({ op: 'keyboardPress', key }); } },
  };

  const app = {
    async firstWindow() { return page; },
  };

  return { app, calls };
}

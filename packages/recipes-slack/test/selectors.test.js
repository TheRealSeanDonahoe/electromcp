// selectors.test.js — version-pinning end of the recipe.
//
// Two cases are enough to lock in the contract:
//   1. an exact-match catalog file loads cleanly (and the four bound tools
//      are actually present on the returned recipe object).
//   2. a wholly unknown major version throws SelectorVersionMismatch — proof
//      that selector pinning fails LOUD at boot, not silent at tool-call.

import { makeSlackRecipe, withAuditLog } from './helpers.js';

describe('createSlackRecipe — selector loading', () => {
  let audit;
  beforeEach(() => { audit = withAuditLog(); });
  afterEach(() => { audit.cleanup(); });

  test('loads bundled selectors.4.39.0.json and exposes 5 tools', () => {
    const slack = makeSlackRecipe();
    expect(slack.recipe.selectors.matchKind).toBe('exact');
    expect(slack.recipe.selectors.catalog.version).toBe('4.39.0');
    // Sanity-check the catalog actually contains the named selectors the
    // tools depend on — guards against accidental rename / typo drift.
    const sels = slack.recipe.selectors.catalog.states.workspace.selectors;
    const names = sels.map((s) => s.name);
    for (const required of [
      'channel_list_item',
      'message_feed_item',
      'composer_input',
      'composer_send',
      'search_button',
      'search_input',
      'search_result_item',
      'reaction_add_button',
      'emoji_picker_search',
      'emoji_picker_result',
    ]) {
      expect(names).toContain(required);
    }
    // The workspace_switcher selector lives in its own state — proves the
    // multi-state catalog layout works for the new list-workspaces tool.
    const switcherSels =
      slack.recipe.selectors.catalog.states.workspace_switcher.selectors;
    expect(switcherSels.map((s) => s.name)).toContain('workspace_switcher');
    // All five bound tools surface as functions.
    expect(typeof slack.readChannel).toBe('function');
    expect(typeof slack.sendMessage).toBe('function');
    expect(typeof slack.search).toBe('function');
    expect(typeof slack.react).toBe('function');
    expect(typeof slack.listWorkspaces).toBe('function');
  });

  test('unknown major version throws SelectorVersionMismatch at construction', () => {
    expect(() => makeSlackRecipe({ appVersion: '99.0.0' })).toThrow(
      /No selector catalog found/,
    );
  });
});

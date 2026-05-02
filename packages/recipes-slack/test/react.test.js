// react.test.js
//
// Reactions are writes (they create server state). Two cases:
//   - readonly default blocks the call with ReadonlyModeError.
//   - mode: 'write' permits and the reaction-picker selector is fed the
//     emoji shortcode.

import { makeSlackRecipe, makePageMock, withAuditLog } from './helpers.js';

describe('slackReact', () => {
  let audit;
  beforeEach(() => { audit = withAuditLog(); });
  afterEach(() => { audit.cleanup(); });

  test('readonly mode blocks react with ReadonlyModeError', async () => {
    const slack = makeSlackRecipe();
    const mock = makePageMock();
    await expect(
      slack.react({
        messageUrl: 'https://acme.slack.com/archives/C1/p1700000000',
        emoji: 'tada',
        electronApp: mock.electronApp,
      }),
    ).rejects.toMatchObject({ name: 'ReadonlyModeError' });
    expect(mock.calls).toHaveLength(0);
  });

  test('mode: write permits react and fills the emoji picker', async () => {
    const slack = makeSlackRecipe({ mode: 'write' });
    const mock = makePageMock();
    const result = await slack.react({
      messageUrl: 'https://acme.slack.com/archives/C1/p1700000000',
      emoji: 'tada',
      electronApp: mock.electronApp,
    });
    expect(result).toEqual({ ok: true, emoji: 'tada' });

    const pickerFill = mock.calls.find(
      (c) =>
        c.op === 'fill' && c.args[0] === '[data-qa="emoji_picker_search_input"]',
    );
    expect(pickerFill).toBeDefined();
    expect(pickerFill.args[1]).toBe('tada');
  });
});

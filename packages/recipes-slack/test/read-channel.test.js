// read-channel.test.js
//
// Covers the four interesting paths through `slack_read_channel`:
//   - happy path: returns scraped messages.
//   - PII redact (default): emails in message text are sentinel'd.
//   - PII allow: emails come through raw when the operator opted in.
//   - assertScope: out-of-allowlist channel rejected with AuthScopeError.

import { makeSlackRecipe, makePageMock, withAuditLog } from './helpers.js';

describe('slackReadChannel', () => {
  let audit;
  beforeEach(() => { audit = withAuditLog(); });
  afterEach(() => { audit.cleanup(); });

  test('happy path returns messages and uses the channel selector', async () => {
    const slack = makeSlackRecipe();
    const mock = makePageMock({
      messageRows: [
        { user: 'alice', text: 'first', ts: '2026-05-02T10:00:00Z' },
        { user: 'bob', text: 'second', ts: '2026-05-02T10:01:00Z' },
      ],
    });
    const result = await slack.readChannel({
      channel: 'general',
      electronApp: mock.electronApp,
    });
    expect(result.messages).toHaveLength(2);
    expect(result.messages[0]).toMatchObject({ user: 'alice', text: 'first' });
    // The recipe must navigate via a selector that includes the channel name
    // — proves the tool wired the channel_list_item selector with the arg.
    const navigationCall = mock.calls.find(
      (c) => c.op === 'click' && c.args[0].includes('general'),
    );
    expect(navigationCall).toBeDefined();
  });

  test('default pii: redact strips emails from returned message bodies', async () => {
    const slack = makeSlackRecipe();
    const mock = makePageMock({
      messageRows: [
        { user: 'alice', text: 'ping me at alice@example.com', ts: 'ts1' },
      ],
    });
    const result = await slack.readChannel({
      channel: 'general',
      electronApp: mock.electronApp,
    });
    expect(result.messages[0].text).toContain('[REDACTED-EMAIL]');
    expect(result.messages[0].text).not.toContain('alice@example.com');
  });

  test('pii: allow returns raw email addresses (operator-opted-in)', async () => {
    const slack = makeSlackRecipe({ pii: 'allow' });
    const mock = makePageMock({
      messageRows: [
        { user: 'alice', text: 'ping me at alice@example.com', ts: 'ts1' },
      ],
    });
    const result = await slack.readChannel({
      channel: 'general',
      electronApp: mock.electronApp,
    });
    expect(result.messages[0].text).toContain('alice@example.com');
    expect(result.messages[0].text).not.toContain('[REDACTED');
  });

  test('out-of-scope channel throws AuthScopeError before the page is touched', async () => {
    const slack = makeSlackRecipe();
    const mock = makePageMock();
    await expect(
      slack.readChannel({
        channel: 'private-leadership',
        electronApp: mock.electronApp,
      }),
    ).rejects.toMatchObject({ name: 'AuthScopeError' });
    // Crucially, no driver method should have run — scope guard fires first.
    expect(mock.calls).toHaveLength(0);
  });
});

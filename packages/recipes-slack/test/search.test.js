// search.test.js
//
// Search is read-only and global, so scope checks run on the optional
// `channel` arg only. Two cases:
//   - happy path: returns hits and uses the search_input selector with the
//     query text.
//   - explicit out-of-scope channel argument is rejected.

import { makeSlackRecipe, makePageMock, withAuditLog } from './helpers.js';

describe('slackSearch', () => {
  let audit;
  beforeEach(() => { audit = withAuditLog(); });
  afterEach(() => { audit.cleanup(); });

  test('happy path returns hits and fills the search input', async () => {
    const slack = makeSlackRecipe();
    const mock = makePageMock({
      searchRows: [
        { channel: 'general', user: 'alice', text: 'roadmap notes', ts: 'ts1' },
        { channel: 'random', user: 'bob', text: 'lunch?', ts: 'ts2' },
      ],
    });
    const result = await slack.search({
      query: 'roadmap',
      electronApp: mock.electronApp,
    });
    expect(result.query).toBe('roadmap');
    expect(result.hits).toHaveLength(2);

    const fillCall = mock.calls.find((c) => c.op === 'fill');
    expect(fillCall).toBeDefined();
    expect(fillCall.args[0]).toBe('[data-qa="search_input"]');
    expect(fillCall.args[1]).toBe('roadmap');
  });

  test('explicit out-of-scope channel arg is rejected by assertScope', async () => {
    const slack = makeSlackRecipe();
    const mock = makePageMock();
    await expect(
      slack.search({
        query: 'anything',
        channel: 'private-leadership',
        electronApp: mock.electronApp,
      }),
    ).rejects.toMatchObject({ name: 'AuthScopeError' });
    expect(mock.calls).toHaveLength(0);
  });
});

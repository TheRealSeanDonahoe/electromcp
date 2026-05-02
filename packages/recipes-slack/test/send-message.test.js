// send-message.test.js
//
// Three-case lock on the write-tool security posture + selector wiring:
//   - readonly mode (the default) blocks send with ReadonlyModeError, and
//     no driver method runs (the readonly check fires before the handler).
//   - mode: 'write' permits send and returns ok.
//   - the composer selector + send-button selector are both invoked, in
//     that order, with the user's text — proves the catalog actually feeds
//     the driver.

import { makeSlackRecipe, makePageMock, withAuditLog } from './helpers.js';

describe('slackSendMessage', () => {
  let audit;
  beforeEach(() => { audit = withAuditLog(); });
  afterEach(() => { audit.cleanup(); });

  test('readonly mode blocks send with ReadonlyModeError', async () => {
    const slack = makeSlackRecipe(); // readonly default
    const mock = makePageMock();
    await expect(
      slack.sendMessage({
        channel: 'general',
        text: 'hello',
        electronApp: mock.electronApp,
      }),
    ).rejects.toMatchObject({ name: 'ReadonlyModeError' });
    // Readonly check fires before the handler — no driver call should exist.
    const fillCalls = mock.calls.filter((c) => c.op === 'fill');
    expect(fillCalls).toHaveLength(0);
  });

  test('mode: write permits send and uses composer + send selectors in order', async () => {
    const slack = makeSlackRecipe({ mode: 'write' });
    const mock = makePageMock();
    const result = await slack.sendMessage({
      channel: 'general',
      text: 'hi from the test',
      electronApp: mock.electronApp,
    });
    expect(result).toEqual({ ok: true, channel: 'general' });

    const fillCall = mock.calls.find((c) => c.op === 'fill');
    expect(fillCall).toBeDefined();
    expect(fillCall.args[0]).toBe('[data-qa="texty_input"]');
    expect(fillCall.args[1]).toBe('hi from the test');

    const sendClick = mock.calls.find(
      (c) => c.op === 'click' && c.args[0] === '[data-qa="texty_send_button"]',
    );
    expect(sendClick).toBeDefined();

    // Order: fill must come before the send-button click, otherwise we'd
    // be hitting send on an empty composer.
    const fillIdx = mock.calls.indexOf(fillCall);
    const sendIdx = mock.calls.indexOf(sendClick);
    expect(fillIdx).toBeLessThan(sendIdx);
  });
});

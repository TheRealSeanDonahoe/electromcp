// W7 — discordSend: readonly mode blocks; write mode wires composer.

import { rmSync } from 'node:fs';
import { createDiscordRecipe } from '../dist/index.js';
import { makeTmp, makePage, FIXTURE_VERSION } from './_helpers.js';

describe('discordSend', () => {
  let auditDir;
  let originalAudit;
  beforeEach(() => {
    auditDir = makeTmp();
    originalAudit = process.env.ELECTROMCP_AUDIT_LOG;
    process.env.ELECTROMCP_AUDIT_LOG = `${auditDir}/audit.log`;
  });
  afterEach(() => {
    if (originalAudit === undefined) delete process.env.ELECTROMCP_AUDIT_LOG;
    else process.env.ELECTROMCP_AUDIT_LOG = originalAudit;
    rmSync(auditDir, { recursive: true, force: true });
  });

  test('readonly default blocks the send', async () => {
    const dr = createDiscordRecipe({
      appVersion: FIXTURE_VERSION,
      scope: { allow: { channels: ['general'] } },
    });
    const page = makePage();
    await expect(
      dr.send({ channel: 'general', text: 'hi', electronApp: page }),
    ).rejects.toMatchObject({ name: 'ReadonlyModeError' });
    expect(page.log).toHaveLength(0);
  });

  test('write mode fills the composer and presses Enter', async () => {
    const dr = createDiscordRecipe({
      appVersion: FIXTURE_VERSION,
      scope: { allow: { channels: ['general'] } },
      mode: 'write',
    });
    const page = makePage();
    const out = await dr.send({ channel: 'general', text: 'hello', electronApp: page });
    expect(out).toEqual({ channel: 'general', sent: true });
    expect(page.log).toEqual([
      ['fill', '[role="textbox"][aria-label*="Message"]', 'hello'],
      ['press', '[role="textbox"][aria-label*="Message"]', 'Enter'],
    ]);
  });
});

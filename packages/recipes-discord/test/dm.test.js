// W7 — discordDm: readonly mode blocks; write mode wires DM list + composer.

import { rmSync } from 'node:fs';
import { createDiscordRecipe } from '../dist/index.js';
import { makeTmp, makePage, FIXTURE_VERSION } from './_helpers.js';

describe('discordDm', () => {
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

  test('readonly blocks the DM', async () => {
    const dr = createDiscordRecipe({
      appVersion: FIXTURE_VERSION,
      scope: { allow: { accounts: ['alice'] } },
    });
    const page = makePage();
    await expect(
      dr.dm({ user: 'alice', text: 'hey', electronApp: page }),
    ).rejects.toMatchObject({ name: 'ReadonlyModeError' });
    expect(page.log).toHaveLength(0);
  });

  test('write mode clicks the DM list item, fills composer, presses Enter', async () => {
    const dr = createDiscordRecipe({
      appVersion: FIXTURE_VERSION,
      scope: { allow: { accounts: ['alice'] } },
      mode: 'write',
    });
    const page = makePage();
    const out = await dr.dm({ user: 'alice', text: 'hey', electronApp: page });
    expect(out).toEqual({ user: 'alice', sent: true });
    expect(page.log).toEqual([
      ['click', '[role="link"][aria-label*="DM"]'],
      ['fill', '[role="textbox"][aria-label*="Message"]', 'hey'],
      ['press', '[role="textbox"][aria-label*="Message"]', 'Enter'],
    ]);
  });
});

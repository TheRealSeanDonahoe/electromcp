// W7 — discordReadChannel: scope, redaction, happy path.

import { rmSync, readFileSync, existsSync } from 'node:fs';
import { createDiscordRecipe } from '../dist/index.js';
import { makeTmp, makePage, FIXTURE_VERSION } from './_helpers.js';

function makeRecipe(overrides = {}) {
  return createDiscordRecipe({
    appVersion: FIXTURE_VERSION,
    // `workspaces` axis is required now that Discord guilds forward as
    // `args.workspace` for the scope check.
    scope: {
      allow: { workspaces: ['acme'], channels: ['general', 'random'] },
    },
    ...overrides,
  });
}

describe('discordReadChannel', () => {
  let auditDir;
  let auditPath;
  let originalAudit;
  beforeEach(() => {
    auditDir = makeTmp();
    auditPath = `${auditDir}/audit.log`;
    originalAudit = process.env.ELECTROMCP_AUDIT_LOG;
    process.env.ELECTROMCP_AUDIT_LOG = auditPath;
  });
  afterEach(() => {
    if (originalAudit === undefined) delete process.env.ELECTROMCP_AUDIT_LOG;
    else process.env.ELECTROMCP_AUDIT_LOG = originalAudit;
    rmSync(auditDir, { recursive: true, force: true });
  });

  test('returns scraped messages on happy path and writes audit entry', async () => {
    const dr = makeRecipe();
    const page = makePage({
      messages: [
        { id: 'chat-messages-1', author: 'alice', body: 'hello world' },
      ],
    });
    const out = await dr.readChannel({
      guild: 'acme',
      channel: 'general',
      electronApp: page,
    });
    expect(out.guild).toBe('acme');
    expect(out.channel).toBe('general');
    expect(out.messages).toHaveLength(1);
    expect(out.messages[0]).toMatchObject({ id: 'chat-messages-1', author: 'alice', body: 'hello world' });

    // Confirms wiring used the catalog's selector strings.
    expect(page.log).toEqual(
      expect.arrayContaining([
        ['click', '[role="link"][aria-label*="(channel)"]'],
        ['$$', '[id^="chat-messages-"]'],
      ]),
    );
    expect(existsSync(auditPath)).toBe(true);
    const entry = JSON.parse(readFileSync(auditPath, 'utf8').trim());
    expect(entry.tool).toBe('discord_read_channel');
  });

  test('rejects out-of-scope channel before touching the page', async () => {
    const dr = makeRecipe();
    const page = makePage();
    await expect(
      dr.readChannel({ guild: 'acme', channel: 'leadership-only', electronApp: page }),
    ).rejects.toMatchObject({ name: 'AuthScopeError' });
    expect(page.log).toHaveLength(0);
  });

  test('redacts PII (phone) in scraped message bodies by default', async () => {
    const dr = makeRecipe();
    const page = makePage({
      messages: [
        { id: 'chat-messages-2', author: 'bob', body: 'call me 555-867-5309' },
      ],
    });
    const out = await dr.readChannel({ guild: 'acme', channel: 'general', electronApp: page });
    expect(out.messages[0].body).toContain('[REDACTED-PHONE]');
    expect(out.messages[0].body).not.toContain('555-867-5309');
  });

  test('pii: allow returns raw body untouched', async () => {
    const dr = makeRecipe({ pii: 'allow' });
    const page = makePage({
      messages: [
        { id: 'chat-messages-3', author: 'carol', body: 'reach me at carol@example.com' },
      ],
    });
    const out = await dr.readChannel({ guild: 'acme', channel: 'general', electronApp: page });
    expect(out.messages[0].body).toBe('reach me at carol@example.com');
  });
});

// W7 — discordListServers + defaultWorkspace + rateLimit forwarding.

import { rmSync } from 'node:fs';
import { createDiscordRecipe } from '../dist/index.js';
import { makeTmp, makePage, FIXTURE_VERSION } from './_helpers.js';

describe('discordListServers + factory new fields', () => {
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

  test('listServers returns the two sidebar entries from the mock harness', async () => {
    const dr = createDiscordRecipe({
      appVersion: FIXTURE_VERSION,
      // listServers synthesizes `workspace: '__list__'` for the scope axis.
      // Recipe authors opt-in by allowing it (or `'*'`).
      scope: { allow: { workspaces: ['__list__'] } },
    });

    const sidebarSel = '[class*="listItem"][class*="guild"]';
    const page = makePage({
      selectorMap: {
        [sidebarSel]: [
          { attrs: { 'data-list-item-id': 'guild-1', 'aria-label': 'Acme HQ' }, text: 'Acme HQ' },
          { attrs: { 'data-list-item-id': 'guild-2', 'aria-label': 'Open Source Lounge' }, text: 'Open Source Lounge' },
        ],
      },
    });

    const out = await dr.listServers({ electronApp: page });
    expect(out.servers).toHaveLength(2);
    expect(out.servers).toEqual([
      { id: 'guild-1', name: 'Acme HQ' },
      { id: 'guild-2', name: 'Open Source Lounge' },
    ]);
    expect(page.log).toEqual(
      expect.arrayContaining([['$$', sidebarSel]]),
    );
  });

  test('defaultWorkspace is injected when guild is omitted on send (write)', async () => {
    const dr = createDiscordRecipe({
      appVersion: FIXTURE_VERSION,
      scope: {
        allow: { workspaces: ['acme'], channels: ['general'] },
      },
      mode: 'write',
      defaultWorkspace: 'acme',
    });
    const page = makePage();
    // guild omitted — defaultWorkspace 'acme' should fill in for scope check.
    const out = await dr.send({
      channel: 'general',
      text: 'hello',
      electronApp: page,
    });
    expect(out).toEqual({ channel: 'general', sent: true });
    expect(page.log).toEqual([
      ['fill', '[role="textbox"][aria-label*="Message"]', 'hello'],
      ['press', '[role="textbox"][aria-label*="Message"]', 'Enter'],
    ]);
  });

  test('defaultWorkspace mismatch with scope still throws AuthScopeError', async () => {
    const dr = createDiscordRecipe({
      appVersion: FIXTURE_VERSION,
      scope: { allow: { workspaces: ['acme'], channels: ['general'] } },
      mode: 'write',
      defaultWorkspace: 'not-on-list',
    });
    const page = makePage();
    await expect(
      dr.send({ channel: 'general', text: 'hi', electronApp: page }),
    ).rejects.toMatchObject({ name: 'AuthScopeError' });
  });

  test('rateLimit: a burst beyond bucketSize observably awaits', async () => {
    // Tiny bucket: 1 token, refilling at 2 tokens/sec → ~500ms wait per extra call.
    const dr = createDiscordRecipe({
      appVersion: FIXTURE_VERSION,
      scope: { allow: { workspaces: ['acme'], channels: ['general'] } },
      mode: 'write',
      rateLimit: { tokensPerSecond: 2, bucketSize: 1 },
    });
    const page = makePage();

    const t0 = Date.now();
    // Two back-to-back calls; second one should be rate_limited and wait.
    await dr.send({ guild: 'acme', channel: 'general', text: 'one', electronApp: page });
    await dr.send({ guild: 'acme', channel: 'general', text: 'two', electronApp: page });
    const elapsed = Date.now() - t0;

    // 1 token consumed immediately, 2nd waits ~500ms. Allow generous slack
    // for slow CI but require *some* observable delay.
    expect(elapsed).toBeGreaterThanOrEqual(300);
  });
});

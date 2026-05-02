// W7 — selectors loading + version-pin enforcement.

import { rmSync } from 'node:fs';
import { createDiscordRecipe } from '../dist/index.js';
import { makeTmp, withRealCatalog, FIXTURE_VERSION } from './_helpers.js';

describe('createDiscordRecipe — selectors', () => {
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

  test('loads the shipped 0.0.300 catalog and exposes named selectors', () => {
    // The recipe loads from packages/recipes-discord/ at runtime; default
    // factory points at this package's own root so no override needed.
    const dr = createDiscordRecipe({
      appVersion: FIXTURE_VERSION,
      scope: { allow: { channels: ['*'], accounts: ['*'] } },
    });
    expect(dr.recipe.selectors.matchKind).toBe('exact');
    expect(dr.recipe.selectors.catalog.version).toBe(FIXTURE_VERSION);
    const names = dr.recipe.selectors.catalog.states.app.selectors.map((s) => s.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'composer',
        'sendButton',
        'channelLink',
        'messageInFeed',
        'dmListItem',
        'searchInput',
      ]),
    );
  });

  test('throws SelectorVersionMismatch for unknown app version', () => {
    expect(() =>
      createDiscordRecipe({
        appVersion: '99.0.0',
        scope: { allow: { channels: ['*'] } },
      }),
    ).toThrow(/No selector catalog found/);
  });
});

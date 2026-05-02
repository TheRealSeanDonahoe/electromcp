// create-issue tests — readonly blocks, write allows, scope respected.

import { createLinearRecipe, linearCreateIssue } from '../dist/index.js';
import { makeSelectorsDir, makeAuditTmp, makeMockApp, cleanupTmp, FIXTURE_VERSION } from './_harness.js';

describe('linearCreateIssue', () => {
  let selectorsDir;
  let audit;
  let originalAuditEnv;

  beforeEach(() => {
    selectorsDir = makeSelectorsDir();
    audit = makeAuditTmp();
    originalAuditEnv = process.env.ELECTROMCP_AUDIT_LOG;
    process.env.ELECTROMCP_AUDIT_LOG = audit.path;
  });

  afterEach(() => {
    if (originalAuditEnv === undefined) delete process.env.ELECTROMCP_AUDIT_LOG;
    else process.env.ELECTROMCP_AUDIT_LOG = originalAuditEnv;
    cleanupTmp(selectorsDir);
    cleanupTmp(audit.dir);
  });

  test('readonly default blocks the write tool', async () => {
    const recipe = createLinearRecipe({
      appVersion: FIXTURE_VERSION,
      selectorsDir,
      scope: { allow: { workspaces: ['acme'] } },
    });
    const { app } = makeMockApp();

    await expect(
      linearCreateIssue({
        recipe,
        team: 'acme',
        title: 'New issue',
        description: 'desc',
        electronApp: app,
      }),
    ).rejects.toMatchObject({ name: 'ReadonlyModeError' });
  });

  test('write mode fills title + description and submits', async () => {
    const recipe = createLinearRecipe({
      appVersion: FIXTURE_VERSION,
      selectorsDir,
      mode: 'write',
      scope: { allow: { workspaces: ['acme'] } },
    });
    const { app, calls } = makeMockApp();

    const result = await linearCreateIssue({
      recipe,
      team: 'acme',
      title: 'Onboard new SE',
      description: 'Pair with them on day 1.',
      priority: 'high',
      electronApp: app,
    });

    expect(result).toEqual({ ok: true, team: 'acme', title: 'Onboard new SE' });

    // Selector wiring: title and description got filled with the right text.
    const fills = calls.filter((c) => c.op === 'fill');
    expect(fills).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ selector: '[data-placeholder*="Issue title"]', value: 'Onboard new SE' }),
        expect.objectContaining({ selector: '[data-placeholder*="Add description"]', value: 'Pair with them on day 1.' }),
      ]),
    );

    // Priority + submit keypresses fired.
    const presses = calls.filter((c) => c.op === 'keyboardPress').map((c) => c.key);
    expect(presses).toEqual(['2', 'Meta+Enter']);
  });

  test('rejects out-of-allowlist team', async () => {
    const recipe = createLinearRecipe({
      appVersion: FIXTURE_VERSION,
      selectorsDir,
      mode: 'write',
      scope: { allow: { workspaces: ['acme'] } },
    });
    const { app } = makeMockApp();

    await expect(
      linearCreateIssue({
        recipe,
        team: 'rivals',
        title: 'Leak strategy',
        description: 'no',
        electronApp: app,
      }),
    ).rejects.toMatchObject({ name: 'AuthScopeError' });
  });
});

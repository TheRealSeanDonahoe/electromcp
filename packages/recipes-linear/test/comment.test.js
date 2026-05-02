// comment tests — readonly blocks, write allows.

import { createLinearRecipe, linearComment } from '../dist/index.js';
import { makeSelectorsDir, makeAuditTmp, makeMockApp, cleanupTmp, FIXTURE_VERSION } from './_harness.js';

describe('linearComment', () => {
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
      linearComment({ recipe, team: 'acme', id: 'ABC-1', text: 'lgtm', electronApp: app }),
    ).rejects.toMatchObject({ name: 'ReadonlyModeError' });
  });

  test('write mode fills the comment input and submits with Cmd+Enter', async () => {
    const recipe = createLinearRecipe({
      appVersion: FIXTURE_VERSION,
      selectorsDir,
      mode: 'write',
      scope: { allow: { workspaces: ['acme'] } },
    });
    const { app, calls } = makeMockApp();

    const result = await linearComment({
      recipe,
      team: 'acme',
      id: 'ABC-1',
      text: 'Pushing fix shortly.',
      electronApp: app,
    });
    expect(result).toEqual({ ok: true, id: 'ABC-1' });

    const fills = calls.filter((c) => c.op === 'fill');
    expect(fills.find((f) => f.selector === '[data-placeholder*="comment"]' && f.value === 'Pushing fix shortly.')).toBeTruthy();

    const presses = calls.filter((c) => c.op === 'keyboardPress').map((c) => c.key);
    expect(presses).toContain('Meta+Enter');
  });
});

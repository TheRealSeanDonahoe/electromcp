// move-issue tests — readonly blocks, write allows, both branches exercised.

import { createLinearRecipe, linearMoveIssue } from '../dist/index.js';
import { makeSelectorsDir, makeAuditTmp, makeMockApp, cleanupTmp, FIXTURE_VERSION } from './_harness.js';

describe('linearMoveIssue', () => {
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
      linearMoveIssue({ recipe, team: 'acme', id: 'ABC-1', status: 'Done', electronApp: app }),
    ).rejects.toMatchObject({ name: 'ReadonlyModeError' });
  });

  test('write mode + status branch clicks status picker and types', async () => {
    const recipe = createLinearRecipe({
      appVersion: FIXTURE_VERSION,
      selectorsDir,
      mode: 'write',
      scope: { allow: { workspaces: ['acme'] } },
    });
    const { app, calls } = makeMockApp();

    const result = await linearMoveIssue({
      recipe,
      team: 'acme',
      id: 'ABC-1',
      status: 'Done',
      electronApp: app,
    });
    expect(result).toEqual({ ok: true, id: 'ABC-1', project: undefined, status: 'Done' });

    // Verified: clicked the issue, clicked status picker, filled status, pressed Enter.
    const opLog = calls.map((c) => c.op);
    expect(opLog).toEqual(expect.arrayContaining(['click', 'fill', 'keyboardPress']));
    const fills = calls.filter((c) => c.op === 'fill');
    expect(fills.find((f) => f.value === 'Done')).toBeTruthy();
  });

  test('write mode + project branch fires Cmd+Shift+P then fills', async () => {
    const recipe = createLinearRecipe({
      appVersion: FIXTURE_VERSION,
      selectorsDir,
      mode: 'write',
      scope: { allow: { workspaces: ['acme'] } },
    });
    const { app, calls } = makeMockApp();

    await linearMoveIssue({
      recipe,
      team: 'acme',
      id: 'ABC-2',
      project: 'Q3 launch',
      electronApp: app,
    });

    const presses = calls.filter((c) => c.op === 'keyboardPress').map((c) => c.key);
    expect(presses).toEqual(expect.arrayContaining(['Meta+Shift+P', 'Enter']));
    const fills = calls.filter((c) => c.op === 'fill');
    expect(fills.find((f) => f.value === 'Q3 launch')).toBeTruthy();
  });

  test('throws when neither project nor status given', async () => {
    const recipe = createLinearRecipe({
      appVersion: FIXTURE_VERSION,
      selectorsDir,
      mode: 'write',
      scope: { allow: { workspaces: ['acme'] } },
    });
    const { app } = makeMockApp();
    await expect(
      linearMoveIssue({ recipe, team: 'acme', id: 'ABC-3', electronApp: app }),
    ).rejects.toThrow(/either `project` or `status`/);
  });
});

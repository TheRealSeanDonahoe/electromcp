// list-teams tests — happy path returns parsed { id, name } pairs and
// proves the readonly tool plays nice with the scope check by relying
// on either an explicit `team` arg or `defaultTeam` injection.

import { createLinearRecipe, linearListTeams } from '../dist/index.js';
import {
  makeSelectorsDir,
  makeAuditTmp,
  makeMockApp,
  cleanupTmp,
  FIXTURE_VERSION,
} from './_harness.js';

describe('linearListTeams', () => {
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

  test('happy path: returns parsed teams from the team switcher', async () => {
    const recipe = createLinearRecipe({
      appVersion: FIXTURE_VERSION,
      selectorsDir,
      scope: { allow: { workspaces: ['acme'] } },
    });
    const { app, calls } = makeMockApp({
      teamItems: [
        { id: 'acme', name: 'Acme Corp' },
        { id: 'rivals', name: 'Rivals Inc' },
      ],
    });

    const teams = await linearListTeams({
      recipe,
      team: 'acme', // satisfies assertScope
      electronApp: app,
    });

    expect(teams).toEqual([
      { id: 'acme', name: 'Acme Corp' },
      { id: 'rivals', name: 'Rivals Inc' },
    ]);
    // Verified: clicked the switcher and enumerated children.
    const ops = calls.map((c) => c.op);
    expect(ops).toContain('click');
    expect(ops).toContain('all');
  });
});

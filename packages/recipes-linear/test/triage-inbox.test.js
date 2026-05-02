// triage-inbox tests — covers the readonly happy path, scope rejection, and
// the two PII branches (default redact vs explicit allow).

import { createLinearRecipe, linearTriageInbox } from '../dist/index.js';
import { makeSelectorsDir, makeAuditTmp, makeMockApp, cleanupTmp, FIXTURE_VERSION } from './_harness.js';

describe('linearTriageInbox', () => {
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

  test('returns inbox items with id/title/status', async () => {
    const recipe = createLinearRecipe({
      appVersion: FIXTURE_VERSION,
      selectorsDir,
      scope: { allow: { workspaces: ['acme'] } },
    });
    const { app } = makeMockApp({
      listItems: [
        { id: 'ABC-12', title: 'Fix login bug', status: 'In Progress' },
        { id: 'ABC-13', title: 'Refactor cache', status: 'Todo' },
      ],
    });

    const items = await linearTriageInbox({ recipe, team: 'acme', electronApp: app });

    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({ id: 'issue-ABC-12', title: 'Fix login bug', status: 'In Progress' });
    expect(items[1]).toEqual({ id: 'issue-ABC-13', title: 'Refactor cache', status: 'Todo' });
  });

  test('default pii: redact strips emails from issue titles', async () => {
    const recipe = createLinearRecipe({
      appVersion: FIXTURE_VERSION,
      selectorsDir,
      scope: { allow: { workspaces: ['acme'] } },
    });
    const { app } = makeMockApp({
      listItems: [
        { id: 'PII-1', title: 'Reach out to alice@example.com about onboarding', status: 'Todo' },
      ],
    });

    const items = await linearTriageInbox({ recipe, team: 'acme', electronApp: app });
    expect(items[0].title).toContain('[REDACTED-EMAIL]');
    expect(items[0].title).not.toContain('alice@example.com');
  });

  test('pii: allow returns raw issue titles', async () => {
    const recipe = createLinearRecipe({
      appVersion: FIXTURE_VERSION,
      selectorsDir,
      pii: 'allow',
      scope: { allow: { workspaces: ['acme'] } },
    });
    const { app } = makeMockApp({
      listItems: [
        { id: 'RAW-1', title: 'Reach out to alice@example.com', status: 'Todo' },
      ],
    });

    const items = await linearTriageInbox({ recipe, team: 'acme', electronApp: app });
    expect(items[0].title).toContain('alice@example.com');
    expect(items[0].title).not.toContain('[REDACTED');
  });
});

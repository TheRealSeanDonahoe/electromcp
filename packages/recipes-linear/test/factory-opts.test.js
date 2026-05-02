// factory-opts tests — verify the new createLinearRecipe options that
// were threaded through from the recipes-template foundation:
//
//   1. defaultTeam → defaultWorkspace injection (when team is omitted on
//      a tool call, the configured default is used to satisfy assertScope).
//   2. rateLimit override is honored on getRateLimitStatus AND a burst
//      that exceeds the bucket awaits a refill (no throw).

import { readFileSync } from 'node:fs';
import {
  createLinearRecipe,
  linearListTeams,
} from '../dist/index.js';
import {
  makeSelectorsDir,
  makeAuditTmp,
  makeMockApp,
  cleanupTmp,
  FIXTURE_VERSION,
} from './_harness.js';

describe('createLinearRecipe new options', () => {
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

  test('defaultTeam injection: tool omits `team`, scope check still passes', async () => {
    const recipe = createLinearRecipe({
      appVersion: FIXTURE_VERSION,
      selectorsDir,
      scope: { allow: { workspaces: ['acme'] } },
      defaultTeam: 'acme',
    });
    // Surface check: defaultWorkspace bled through to the resolved config.
    expect(recipe.config.defaultWorkspace).toBe('acme');

    const { app } = makeMockApp({
      teamItems: [{ id: 'acme', name: 'Acme Corp' }],
    });

    // No `team` passed; defaultTeam injection should keep assertScope happy.
    const teams = await linearListTeams({ recipe, electronApp: app });
    expect(teams).toEqual([{ id: 'acme', name: 'Acme Corp' }]);

    // Audit entry recorded the injected workspace.
    const lines = readFileSync(audit.path, 'utf8').trim().split('\n').filter(Boolean);
    const entry = JSON.parse(lines[lines.length - 1]);
    expect(entry.outcome).toBe('success');
    expect(entry.args).toMatchObject({ workspace: 'acme' });
  });

  test('rateLimit override: status surface reports overridden bucket', () => {
    const recipe = createLinearRecipe({
      appVersion: FIXTURE_VERSION,
      selectorsDir,
      scope: { allow: { workspaces: ['acme'] } },
      rateLimit: { tokensPerSecond: 4, bucketSize: 7 },
    });
    const status = recipe.getRateLimitStatus();
    expect(status.bucketSize).toBe(7);
    expect(status.available).toBe(7);
  });

  test('rateLimit integration: burst exceeds bucket, third call awaits refill', async () => {
    // Tight bucket + fast refill so we can prove the wait without burning a
    // full second of test time. 20 tok/s = 50ms per token.
    const recipe = createLinearRecipe({
      appVersion: FIXTURE_VERSION,
      selectorsDir,
      scope: { allow: { workspaces: ['acme'] } },
      defaultTeam: 'acme',
      rateLimit: { tokensPerSecond: 20, bucketSize: 2 },
    });
    const { app } = makeMockApp({
      teamItems: [{ id: 'acme', name: 'Acme Corp' }],
    });

    const start = Date.now();
    const results = await Promise.all(
      [0, 1, 2].map(() => linearListTeams({ recipe, electronApp: app })),
    );
    const elapsed = Date.now() - start;

    expect(results).toHaveLength(3);
    results.forEach((r) => expect(r).toEqual([{ id: 'acme', name: 'Acme Corp' }]));

    // 3rd call had to wait ~50ms for one refilled token. Lower bound is
    // forgiving (timer jitter); upper bound proves we didn't wait a full
    // second and didn't deadlock.
    expect(elapsed).toBeGreaterThanOrEqual(40);
    expect(elapsed).toBeLessThan(800);

    // At least one audit entry should be tagged 'rate_limited'.
    const lines = readFileSync(audit.path, 'utf8').trim().split('\n').filter(Boolean);
    const outcomes = lines.map((l) => JSON.parse(l).outcome);
    expect(outcomes.filter((o) => o === 'rate_limited').length).toBeGreaterThanOrEqual(1);
    expect(outcomes.filter((o) => o === 'success').length).toBeGreaterThanOrEqual(2);
  });
});

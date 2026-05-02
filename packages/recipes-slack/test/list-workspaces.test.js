// list-workspaces.test.js
//
// Covers the new `slackListWorkspaces` discovery tool plus the two recipe-
// template foundation features that the Slack factory now forwards:
//   - defaultWorkspace injection (Foundation 1).
//   - rateLimit pass-through (Foundation 2).
//
// We don't re-test the recipe-template's pipeline — that suite already
// proves the mechanics. We test that the Slack factory wires them through
// correctly and that the new tool's selector resolution + result shape
// behave as documented.

import { readFileSync } from 'node:fs';
import {
  makeSlackRecipe,
  makePageMock,
  withAuditLog,
} from './helpers.js';

describe('slackListWorkspaces', () => {
  let audit;
  beforeEach(() => { audit = withAuditLog(); });
  afterEach(() => { audit.cleanup(); });

  test('happy path returns scraped workspaces and uses the switcher selector', async () => {
    const slack = makeSlackRecipe();
    const mock = makePageMock({
      workspaceRows: [
        { name: 'Acme', ariaLabel: 'Acme — Slack' },
        { name: 'Beta Co', ariaLabel: 'Beta Co workspace' },
      ],
    });
    const result = await slack.listWorkspaces({
      electronApp: mock.electronApp,
    });
    expect(result.workspaces).toHaveLength(2);
    expect(result.workspaces[0]).toMatchObject({ name: 'Acme' });
    expect(result.workspaces[1]).toMatchObject({ name: 'Beta Co' });

    // The recipe must scrape via the workspace_switcher selector — proves
    // the new selectors.<version>.json state is wired up.
    const evalCall = mock.calls.find(
      (c) => c.op === '$$eval' && c.args[0].includes('workspace_switcher'),
    );
    expect(evalCall).toBeDefined();
  });

  test('empty switcher returns empty workspaces array (no crash)', async () => {
    const slack = makeSlackRecipe();
    const mock = makePageMock({ workspaceRows: [] });
    const result = await slack.listWorkspaces({
      electronApp: mock.electronApp,
    });
    expect(result.workspaces).toEqual([]);
  });
});

describe('createSlackRecipe — defaultWorkspace + rateLimit forwarding', () => {
  let audit;
  beforeEach(() => { audit = withAuditLog(); });
  afterEach(() => { audit.cleanup(); });

  test('defaultWorkspace is injected into args.workspace when caller omits it', async () => {
    // Scope only allows the `acme` workspace — so a missing workspace would
    // pass scope (channel match wins). The proof is in the audit log: the
    // entry should record workspace='acme' even though the caller didn't
    // pass one. This is exactly the recipe-template's Foundation 1 contract,
    // routed through the Slack factory.
    const slack = makeSlackRecipe({ defaultWorkspace: 'acme' });
    const mock = makePageMock({
      messageRows: [{ user: 'a', text: 'hi', ts: 'ts1' }],
    });
    await slack.readChannel({
      channel: 'general',
      electronApp: mock.electronApp,
    });

    const lines = readFileSync(audit.auditPath, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean);
    expect(lines.length).toBeGreaterThanOrEqual(1);
    const entry = JSON.parse(lines[0]);
    expect(entry.tool).toBe('slack_read_channel');
    expect(entry.args.workspace).toBe('acme');
    expect(entry.outcome).toBe('success');
  });

  test('rateLimit override is honored — bursts past bucket size await refill', async () => {
    // Tight bucket (size 1, 100 tokens/sec → 10ms refill) makes timing
    // deterministic without slowing the suite. The 2nd & 3rd calls have to
    // wait for refill, so at least one audit entry must be 'rate_limited'.
    const slack = makeSlackRecipe({
      defaultWorkspace: 'acme',
      rateLimit: { tokensPerSecond: 100, bucketSize: 1 },
    });

    // Confirm the override actually reached the underlying recipe.
    const status = slack.recipe.getRateLimitStatus();
    expect(status.bucketSize).toBe(1);
    expect(status.available).toBe(1);

    const mock = makePageMock({
      messageRows: [{ user: 'a', text: 'hi', ts: 'ts1' }],
    });

    const start = Date.now();
    const calls = [];
    for (let i = 0; i < 3; i++) {
      calls.push(
        slack.readChannel({
          channel: 'general',
          electronApp: mock.electronApp,
        }),
      );
    }
    await Promise.all(calls);
    const elapsed = Date.now() - start;

    // 3 calls, bucket of 1, refill 10ms each → minimum ~20ms of waiting.
    // Generous upper bound for CI jitter, generous enough that we won't
    // wait an unreasonable time.
    expect(elapsed).toBeGreaterThanOrEqual(15);
    expect(elapsed).toBeLessThan(800);

    // At least one of the 3 audit entries should record 'rate_limited'.
    const lines = readFileSync(audit.auditPath, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean);
    const outcomes = lines.map((l) => JSON.parse(l).outcome);
    expect(outcomes.filter((o) => o === 'rate_limited').length).toBeGreaterThanOrEqual(1);
  });
});

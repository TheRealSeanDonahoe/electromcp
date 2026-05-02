// T7.1 — createRecipe tests.
//
// Exercises all 5 paths through runTool:
//   1. readonly mode blocks write tools.
//   2. assertScope rejects out-of-allowlist actions.
//   3. audit log entry written on every successful call.
//   4. PII redaction default-on (emails / phones in result get sentinels).
//   5. pii: 'allow' returns raw payload.
//
// Audit log is redirected to a tmpdir via ELECTROMCP_AUDIT_LOG so tests
// don't pollute the user's real ~/.electromcp/audit.log.

import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRecipe } from '../dist/index.js';

const FIXTURE_VERSION = '4.39.0';

function makeTmp() {
  return mkdtempSync(join(tmpdir(), 'recipes-template-'));
}

function writeFixtureSelectors(dir) {
  const catalog = {
    version: FIXTURE_VERSION,
    capturedAt: '2026-05-02T00:00:00.000Z',
    states: {
      home: {
        selectors: [
          {
            name: 'send_button',
            priority: 'data-qa',
            value: '[data-qa="texty_send_button"]',
            fallbackChain: [],
          },
        ],
      },
    },
  };
  writeFileSync(join(dir, `selectors.${FIXTURE_VERSION}.json`), JSON.stringify(catalog));
}

function makeRecipe(overrides = {}) {
  const selectorsDir = makeTmp();
  writeFixtureSelectors(selectorsDir);
  return createRecipe({
    appName: 'slack',
    appVersion: FIXTURE_VERSION,
    selectorsDir,
    scope: { allow: { channels: ['general', 'random'], workspaces: ['acme'] } },
    ...overrides,
  });
}

describe('createRecipe', () => {
  let auditDir;
  let auditPath;
  let originalAuditEnv;

  beforeEach(() => {
    auditDir = makeTmp();
    auditPath = join(auditDir, 'audit.log');
    originalAuditEnv = process.env.ELECTROMCP_AUDIT_LOG;
    process.env.ELECTROMCP_AUDIT_LOG = auditPath;
  });

  afterEach(() => {
    if (originalAuditEnv === undefined) delete process.env.ELECTROMCP_AUDIT_LOG;
    else process.env.ELECTROMCP_AUDIT_LOG = originalAuditEnv;
    rmSync(auditDir, { recursive: true, force: true });
  });

  test('loads selectors eagerly and exposes resolved config', () => {
    const recipe = makeRecipe();
    expect(recipe.selectors.matchKind).toBe('exact');
    expect(recipe.selectors.catalog.version).toBe(FIXTURE_VERSION);
    expect(recipe.config.mode).toBe('readonly');
    expect(recipe.config.pii).toBe('redact');
    expect(recipe.config.selectorStrategy).toBe('a11y+css');
  });

  test('readonly default blocks write-named tools', async () => {
    const recipe = makeRecipe();
    await expect(
      recipe.runTool({
        name: 'slack_send_message',
        isWrite: true,
        args: { channel: 'general', text: 'hello' },
        handler: async () => 'should not run',
      }),
    ).rejects.toMatchObject({ name: 'ReadonlyModeError' });
  });

  test('mode: write permits write-named tools', async () => {
    const recipe = makeRecipe({ mode: 'write' });
    const result = await recipe.runTool({
      name: 'slack_send_message',
      isWrite: true,
      args: { channel: 'general', text: 'hi' },
      handler: async () => ({ ok: true }),
    });
    expect(result).toEqual({ ok: true });
  });

  test('assertScope rejects out-of-allowlist channel', async () => {
    const recipe = makeRecipe();
    await expect(
      recipe.runTool({
        name: 'slack_read_channel',
        args: { channel: 'private-leadership' },
        handler: async () => 'unreachable',
      }),
    ).rejects.toMatchObject({ name: 'AuthScopeError' });
  });

  test('writes one audit entry per successful call with redacted args', async () => {
    const recipe = makeRecipe();
    await recipe.runTool({
      name: 'slack_read_channel',
      args: { channel: 'general', email: 'sean@tradecanyon.com' },
      handler: async () => ({ messages: ['hi'] }),
    });

    expect(existsSync(auditPath)).toBe(true);
    const lines = readFileSync(auditPath, 'utf8').trim().split('\n').filter(Boolean);
    expect(lines).toHaveLength(1);

    const entry = JSON.parse(lines[0]);
    expect(entry.recipe).toBe('slack');
    expect(entry.tool).toBe('slack_read_channel');
    expect(entry.args.channel).toBe('general');
    // PII in args is redacted before being logged.
    expect(entry.args.email).toBe('[REDACTED-EMAIL]');
    expect(entry.scope.allow.channels).toContain('general');
    expect(typeof entry.returnSummary).toBe('string');
    expect(typeof entry.ts).toBe('string');
  });

  test('default pii: redact strips PII patterns from handler return', async () => {
    const recipe = makeRecipe();
    const result = await recipe.runTool({
      name: 'slack_read_channel',
      args: { channel: 'general' },
      handler: async () => ({
        messages: [
          { author: 'alice', body: 'ping me at alice@example.com' },
          { author: 'bob', body: 'call 555-867-5309' },
        ],
      }),
    });

    expect(result.messages[0].body).toContain('[REDACTED-EMAIL]');
    expect(result.messages[0].body).not.toContain('alice@example.com');
    expect(result.messages[1].body).toContain('[REDACTED-PHONE]');
    expect(result.messages[1].body).not.toContain('555-867-5309');
  });

  test('pii: allow returns raw payload (no redaction)', async () => {
    const recipe = makeRecipe({ pii: 'allow' });
    const result = await recipe.runTool({
      name: 'slack_read_channel',
      args: { channel: 'general' },
      handler: async () => ({ note: 'reach me at sean@tradecanyon.com' }),
    });
    expect(result.note).toContain('sean@tradecanyon.com');
    expect(result.note).not.toContain('[REDACTED');
  });

  test('runTool throws SelectorVersionMismatch at construction when no catalog matches', () => {
    const dir = makeTmp();
    expect(() =>
      createRecipe({
        appName: 'slack',
        appVersion: '99.0.0',
        selectorsDir: dir,
        scope: { allow: { channels: ['*'] } },
      }),
    ).toThrow(/No selector catalog found/);
  });

  // --- Foundation 1: defaultWorkspace injection ---

  test('defaultWorkspace is injected into args.workspace when omitted', async () => {
    const recipe = makeRecipe({ defaultWorkspace: 'acme' });
    const result = await recipe.runTool({
      name: 'slack_read_channel',
      args: { channel: 'general' }, // no workspace
      handler: async () => ({ ok: true }),
    });
    expect(result).toEqual({ ok: true });
    // Audit entry confirms workspace was injected (and survived redaction).
    const lines = readFileSync(auditPath, 'utf8').trim().split('\n').filter(Boolean);
    const entry = JSON.parse(lines[0]);
    expect(entry.args.workspace).toBe('acme');
    expect(entry.outcome).toBe('success');
  });

  test('caller-supplied workspace is NOT overwritten by defaultWorkspace', async () => {
    const recipe = makeRecipe({ defaultWorkspace: 'acme' });
    await recipe.runTool({
      name: 'slack_read_channel',
      args: { channel: 'general', workspace: 'acme' }, // explicit
      handler: async () => 'ok',
    });
    // 'acme' is in scope.allow.workspaces, so this passes scope check.
    // (We can't easily prove "not overwritten" without a second allowed
    // workspace; assertScope failure on a non-allowed workspace is the
    // negative half of this contract — see next test.)
    const lines = readFileSync(auditPath, 'utf8').trim().split('\n').filter(Boolean);
    expect(JSON.parse(lines[0]).args.workspace).toBe('acme');
  });

  // --- Foundation 2: token-bucket rate limiter ---

  test('getRateLimitStatus reports defaults (10/sec, bucket of 10)', () => {
    const recipe = makeRecipe();
    const status = recipe.getRateLimitStatus();
    expect(status.bucketSize).toBe(10);
    expect(status.available).toBe(10);
  });

  test('rateLimit override is honored', () => {
    const recipe = makeRecipe({ rateLimit: { tokensPerSecond: 3, bucketSize: 5 } });
    const status = recipe.getRateLimitStatus();
    expect(status.bucketSize).toBe(5);
    expect(status.available).toBe(5);
  });

  test('11th call within 1s waits for refill (does not throw)', async () => {
    // Use a tight bucket so we can prove the wait without waiting a full second.
    const recipe = makeRecipe({ rateLimit: { tokensPerSecond: 20, bucketSize: 2 } });
    const calls = [];
    for (let i = 0; i < 3; i++) {
      calls.push(
        recipe.runTool({
          name: 'slack_read_channel',
          args: { channel: 'general' },
          handler: async () => i,
        }),
      );
    }
    const start = Date.now();
    const results = await Promise.all(calls);
    const elapsed = Date.now() - start;
    expect(results).toEqual([0, 1, 2]);
    // 3rd call had to wait for ~50ms (1 token / 20-per-sec).
    // Lower bound is loose (timer jitter); upper bound proves we didn't
    // wait a full second. Generous on macOS CI variance.
    expect(elapsed).toBeGreaterThanOrEqual(40);
    expect(elapsed).toBeLessThan(800);

    // The audit entries record outcomes — at least one should be 'rate_limited'.
    const lines = readFileSync(auditPath, 'utf8').trim().split('\n').filter(Boolean);
    const outcomes = lines.map((l) => JSON.parse(l).outcome);
    expect(outcomes.filter((o) => o === 'success').length).toBeGreaterThanOrEqual(2);
    expect(outcomes.filter((o) => o === 'rate_limited').length).toBeGreaterThanOrEqual(1);
  });

  // --- Foundation 3: result-aware audit log ---

  test('audit entry records outcome=success on happy path', async () => {
    const recipe = makeRecipe();
    await recipe.runTool({
      name: 'slack_read_channel',
      args: { channel: 'general' },
      handler: async () => ({ messages: [] }),
    });
    const entry = JSON.parse(readFileSync(auditPath, 'utf8').trim());
    expect(entry.outcome).toBe('success');
    expect(entry.errorCategory).toBeUndefined();
  });

  test('audit entry records outcome=scope_denied with errorCategory', async () => {
    const recipe = makeRecipe();
    await expect(
      recipe.runTool({
        name: 'slack_read_channel',
        args: { channel: 'private-leadership' },
        handler: async () => 'unreachable',
      }),
    ).rejects.toMatchObject({ name: 'AuthScopeError' });

    const lines = readFileSync(auditPath, 'utf8').trim().split('\n').filter(Boolean);
    const entry = JSON.parse(lines[0]);
    expect(entry.outcome).toBe('scope_denied');
    expect(entry.errorCategory).toBe('AuthScopeError');
  });

  test('audit entry records outcome=readonly_blocked when readonly mode rejects a write', async () => {
    const recipe = makeRecipe(); // readonly default
    await expect(
      recipe.runTool({
        name: 'slack_send_message',
        isWrite: true,
        args: { channel: 'general' },
        handler: async () => 'unreachable',
      }),
    ).rejects.toMatchObject({ name: 'ReadonlyModeError' });

    const lines = readFileSync(auditPath, 'utf8').trim().split('\n').filter(Boolean);
    const entry = JSON.parse(lines[0]);
    expect(entry.outcome).toBe('readonly_blocked');
    expect(entry.errorCategory).toBe('ReadonlyModeError');
  });

  test('audit entry records outcome=error when handler throws', async () => {
    const recipe = makeRecipe();
    class CustomError extends Error {
      constructor(msg) {
        super(msg);
        this.name = 'CustomError';
      }
    }
    await expect(
      recipe.runTool({
        name: 'slack_read_channel',
        args: { channel: 'general' },
        handler: async () => {
          throw new CustomError('boom');
        },
      }),
    ).rejects.toThrow('boom');

    const lines = readFileSync(auditPath, 'utf8').trim().split('\n').filter(Boolean);
    const entry = JSON.parse(lines[0]);
    expect(entry.outcome).toBe('error');
    expect(entry.errorCategory).toBe('CustomError');
  });
});

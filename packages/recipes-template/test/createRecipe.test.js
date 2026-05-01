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
});

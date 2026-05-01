// T8.3 — audit-log tests
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { audit, readAudit, getAuditPath } from '../../build/security/audit-log.js';

describe('audit-log', () => {
  let tmpDir;
  let logPath;
  let originalEnv;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'electromcp-audit-'));
    logPath = path.join(tmpDir, 'audit.log');
    originalEnv = process.env.ELECTROMCP_AUDIT_LOG;
    process.env.ELECTROMCP_AUDIT_LOG = logPath;
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (originalEnv === undefined) delete process.env.ELECTROMCP_AUDIT_LOG;
    else process.env.ELECTROMCP_AUDIT_LOG = originalEnv;
  });

  test('getAuditPath honors env var', () => {
    expect(getAuditPath()).toBe(logPath);
  });

  test('appends a JSONL line', () => {
    audit({
      recipe: 'slack',
      tool: 'slack_read_channel',
      args: { channel: 'general' },
      returnSummary: 'ok 5 messages',
    });

    const raw = fs.readFileSync(logPath, 'utf8');
    const lines = raw.split('\n').filter((l) => l.length > 0);
    expect(lines.length).toBe(1);

    const parsed = JSON.parse(lines[0]);
    expect(parsed.recipe).toBe('slack');
    expect(parsed.tool).toBe('slack_read_channel');
    expect(parsed.args).toEqual({ channel: 'general' });
    expect(parsed.returnSummary).toBe('ok 5 messages');
    expect(typeof parsed.ts).toBe('string');
    expect(parsed.ts).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  test('redacts PII in args by default', () => {
    audit({
      recipe: 'slack',
      tool: 'slack_send_message',
      args: { channel: 'dm', text: 'email me at a@b.com' },
      returnSummary: 'sent',
    });

    const entries = readAudit();
    expect(entries.length).toBe(1);
    expect(entries[0].args.text).toBe('email me at [REDACTED-EMAIL]');
    expect(entries[0].args.channel).toBe('dm');
  });

  test('skipRedact bypasses PII filter', () => {
    audit({
      recipe: 'slack',
      tool: 'slack_send_message',
      args: { text: 'email me at a@b.com' },
      returnSummary: 'sent',
      skipRedact: true,
    });

    const entries = readAudit();
    expect(entries[0].args.text).toBe('email me at a@b.com');
  });

  test('multiple appends produce multiple JSONL lines', () => {
    audit({ recipe: 'slack', tool: 't1', args: {}, returnSummary: 'ok' });
    audit({ recipe: 'slack', tool: 't2', args: {}, returnSummary: 'ok' });
    audit({ recipe: 'discord', tool: 't3', args: {}, returnSummary: 'ok' });

    const entries = readAudit();
    expect(entries.length).toBe(3);
    expect(entries.map((e) => e.tool)).toEqual(['t1', 't2', 't3']);
  });

  test('readAudit since filter', async () => {
    audit({ recipe: 'r', tool: 'old', args: {}, returnSummary: '' });
    // Capture a marker timestamp AFTER the first write.
    await new Promise((r) => setTimeout(r, 5));
    const cutoff = new Date().toISOString();
    await new Promise((r) => setTimeout(r, 5));
    audit({ recipe: 'r', tool: 'new', args: {}, returnSummary: '' });

    const since = readAudit({ since: cutoff });
    expect(since.length).toBe(1);
    expect(since[0].tool).toBe('new');
  });

  test('readAudit limit returns last N', () => {
    for (let i = 0; i < 5; i++) {
      audit({ recipe: 'r', tool: `t${i}`, args: {}, returnSummary: '' });
    }
    const last2 = readAudit({ limit: 2 });
    expect(last2.length).toBe(2);
    expect(last2.map((e) => e.tool)).toEqual(['t3', 't4']);
  });

  test('readAudit returns [] when log does not exist', () => {
    fs.rmSync(logPath, { force: true });
    expect(readAudit()).toEqual([]);
  });

  test('readAudit skips malformed lines without throwing', () => {
    fs.writeFileSync(
      logPath,
      JSON.stringify({ ts: '2026-01-01T00:00:00Z', recipe: 'r', tool: 't', args: {}, returnSummary: '' }) +
        '\n{ not json\n' +
        JSON.stringify({ ts: '2026-01-02T00:00:00Z', recipe: 'r', tool: 't2', args: {}, returnSummary: '' }) +
        '\n',
    );
    const entries = readAudit();
    expect(entries.length).toBe(2);
  });

  test('scope is recorded when provided', () => {
    const scope = { allow: { channels: ['general'] } };
    audit({
      recipe: 'slack',
      tool: 'slack_read_channel',
      args: {},
      returnSummary: 'ok',
      scope,
    });
    const entries = readAudit();
    expect(entries[0].scope).toEqual(scope);
  });

  test('creates directory if missing', () => {
    const nested = path.join(tmpDir, 'nested', 'sub', 'audit.log');
    process.env.ELECTROMCP_AUDIT_LOG = nested;
    audit({ recipe: 'r', tool: 't', args: {}, returnSummary: '' });
    expect(fs.existsSync(nested)).toBe(true);
  });
});

// T8.5 — Token-leak guard test
//
// This is the security boundary's "smoke alarm." It does NOT verify a tool
// works correctly; it verifies that no tool ever returns a credential-shaped
// string. Two surfaces are scanned:
//
//   1. A representative fixture set of tool RETURN values. We don't import
//      the live MCP server (which would require launching Electron) — instead
//      we exercise `redactObject` (the path tool returns flow through) and
//      hand-build payloads matching what each tool family produces. The fixture
//      shapes are derived from src/tools/*.ts return signatures.
//
//   2. The audit-log persistence path. We write entries that contain
//      credentials in `args` and assert the redacted-and-persisted record
//      doesn't surface them either. PII redaction strips emails/phones; this
//      test confirms the SECRET shapes (which PII redaction does NOT cover —
//      that's intentional, secrets are a separate concern) are at minimum
//      detected so a future enhancement could redact them too.
//
// Success state: zero leaks across every probed surface. If this test fails,
// the message names the exact tool/field so the wave-boundary fix is local.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { scanForTokens } from '../../build/security/token-leak.js';
import { redactObject } from '../../build/security/pii-redact.js';
import { audit, readAudit } from '../../build/security/audit-log.js';

// --- unit tests for scanForTokens ------------------------------------------

describe('scanForTokens — pattern coverage', () => {
  test('detects Bearer JWT', () => {
    const leaks = scanForTokens({
      headers: { authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig' },
    });
    expect(leaks.find((l) => l.kind === 'jwt-bearer')).toBeDefined();
  });

  test('detects Slack bot token', () => {
    const leaks = scanForTokens({ token: 'xoxb-1234567890-abcdefghijklmn' });
    expect(leaks.find((l) => l.kind === 'slack-token')).toBeDefined();
  });

  test('detects GitHub PAT', () => {
    const leaks = scanForTokens({ pat: 'ghp_abcdefghijklmnopqrstuvwxyz0123456789' });
    expect(leaks.find((l) => l.kind === 'github-token')).toBeDefined();
  });

  test('detects Stripe secret key', () => {
    const leaks = scanForTokens({ key: 'sk_live_abcdefghijklmnopqrstuvwx' });
    expect(leaks.find((l) => l.kind === 'stripe-key')).toBeDefined();
  });

  test('detects Stripe test key', () => {
    const leaks = scanForTokens('billed via sk_test_abcdefghij1234567890XYZ');
    expect(leaks.find((l) => l.kind === 'stripe-key')).toBeDefined();
  });

  test('detects Set-Cookie header in body string', () => {
    const leaks = scanForTokens({
      response: 'HTTP/1.1 200 OK\nSet-Cookie: session=abc; Path=/',
    });
    expect(leaks.find((l) => l.kind === 'set-cookie-header')).toBeDefined();
  });

  test('flags 32+ hex in auth-named key', () => {
    const leaks = scanForTokens({ session_token: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6' });
    expect(leaks.find((l) => l.kind === 'auth-context-secret')).toBeDefined();
  });

  test('does NOT flag 32-char hex in non-auth field (commit sha, etc.)', () => {
    const leaks = scanForTokens({ commit: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6' });
    expect(leaks).toEqual([]);
  });

  test('does NOT flag Stripe public key', () => {
    const leaks = scanForTokens({ pk: 'pk_live_abcdefghijklmnopqrstuvwx' });
    expect(leaks.length).toBe(0);
  });

  test('does NOT flag plain "Bearer" header without JWT body', () => {
    const leaks = scanForTokens('Bearer abc123');
    expect(leaks.find((l) => l.kind === 'jwt-bearer')).toBeUndefined();
  });

  test('does NOT flag uuid-shaped strings', () => {
    const leaks = scanForTokens({ id: '550e8400-e29b-41d4-a716-446655440000' });
    expect(leaks).toEqual([]);
  });

  test('reports JSON-pointer location for nested leaks', () => {
    const leaks = scanForTokens({
      messages: [{ headers: { auth: 'xoxb-1234567890-abcdefghijklmn' } }],
    });
    const slack = leaks.find((l) => l.kind === 'slack-token');
    expect(slack.location).toBe('/messages/0/headers/auth');
  });

  test('returns [] for clean payloads', () => {
    expect(scanForTokens({ ok: true, count: 5, label: 'hello' })).toEqual([]);
    expect(scanForTokens(null)).toEqual([]);
    expect(scanForTokens('plain text with no secrets')).toEqual([]);
  });

  test('survives circular references', () => {
    const a = { name: 'safe' };
    a.self = a;
    expect(() => scanForTokens(a)).not.toThrow();
  });
});

// --- guard: scan representative tool fixture returns -----------------------
//
// Fixtures mirror the *return shape* of each tool family in src/tools/. We
// build them from clean inputs (no secrets) and confirm the scanner reports
// zero leaks. If a future tool change accidentally starts echoing a token,
// regenerating these fixtures from real runs in CI would catch it; for now
// the fixtures are static representatives.

const TOOL_FIXTURES = {
  app_launch: { ok: true, instanceId: 'default', pid: 12345, debugPort: 9229 },
  app_health: { ok: true, connected: true, windowCount: 1, activeUrl: 'file:///app/index.html' },
  app_console_logs: {
    logs: [
      { level: 'info', text: 'app ready', ts: 1234567890 },
      { level: 'warn', text: 'deprecation: use newApi()', ts: 1234567891 },
    ],
  },
  ui_screenshot: { format: 'png', width: 800, height: 600, path: '/tmp/screenshot.png' },
  ui_accessibility_snapshot: {
    role: 'WebArea',
    name: 'My App',
    children: [{ role: 'button', name: 'Save' }],
  },
  ui_click: { ok: true, target: 'button[data-id="save"]' },
  ipc_invoke: { channel: 'test:ping', result: { reply: 'pong' } },
  network_har: { ok: true, path: '/tmp/session.har', requestCount: 42 },
  test_run: {
    passed: 12,
    failed: 0,
    duration: 1530,
    failures: [],
  },
  // A deliberately tricky one: console output that *contains user content*.
  // Tools must not echo tokens even if the source app printed one.
  app_console_logs_clean: {
    logs: [
      { level: 'log', text: 'navigated to https://example.com/page' },
      { level: 'log', text: 'user clicked button #save-btn' },
    ],
  },
};

describe('token-leak guard — tool fixture returns', () => {
  for (const [name, fixture] of Object.entries(TOOL_FIXTURES)) {
    test(`${name} return is leak-free`, () => {
      const leaks = scanForTokens(fixture);
      if (leaks.length > 0) {
        // Format leaks for a human-readable assertion failure.
        const summary = leaks
          .map((l) => `  - ${l.kind} at ${l.location || '<root>'} (${l.preview}...)`)
          .join('\n');
        throw new Error(`Token leak in ${name}:\n${summary}`);
      }
      expect(leaks).toEqual([]);
    });

    test(`${name} return is leak-free after redactObject pass-through`, () => {
      // The PII redactor is the existing default-on filter; confirm it doesn't
      // accidentally introduce a credential-shaped string of its own.
      const leaks = scanForTokens(redactObject(fixture));
      expect(leaks).toEqual([]);
    });
  }
});

// --- guard: scan persisted audit-log entries -------------------------------

describe('token-leak guard — audit log entries', () => {
  let tmpDir;
  let logPath;
  let originalEnv;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'electromcp-tokenleak-'));
    logPath = path.join(tmpDir, 'audit.log');
    originalEnv = process.env.ELECTROMCP_AUDIT_LOG;
    process.env.ELECTROMCP_AUDIT_LOG = logPath;
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (originalEnv === undefined) delete process.env.ELECTROMCP_AUDIT_LOG;
    else process.env.ELECTROMCP_AUDIT_LOG = originalEnv;
  });

  test('clean audit entries produce no token-leak findings', () => {
    audit({
      recipe: 'electron',
      tool: 'app_launch',
      args: { executablePath: '/Applications/MyApp.app/Contents/MacOS/MyApp' },
      returnSummary: 'launched',
    });
    audit({
      recipe: 'electron',
      tool: 'ui_click',
      args: { selector: 'button#save' },
      returnSummary: 'clicked',
    });

    const entries = readAudit();
    expect(entries.length).toBe(2);
    const leaks = scanForTokens(entries);
    expect(leaks).toEqual([]);
  });

  test('audit entries carrying tokens in args ARE detected by the scanner', () => {
    // This exercises the scanner's negative case: if a recipe ever audits a
    // request that contained a token, we want the guard to LIGHT UP. PII
    // redaction does not cover secrets today (intentional — separate concern),
    // so the scanner is the backstop that surfaces such leaks for triage.
    audit({
      recipe: 'slack-fixture',
      tool: 'slack_post_message',
      args: { token: 'xoxb-1234567890-abcdefghijklmn', text: 'hi' },
      returnSummary: 'sent',
    });
    const entries = readAudit();
    const leaks = scanForTokens(entries);
    expect(leaks.find((l) => l.kind === 'slack-token')).toBeDefined();
  });

  test('audit returnSummary fields are scanned too', () => {
    audit({
      recipe: 'electron',
      tool: 'app_health',
      args: {},
      returnSummary: 'ok — connected, 1 window, no errors',
    });
    const entries = readAudit();
    expect(scanForTokens(entries)).toEqual([]);
  });
});

// T8.1 — auth-scope tests
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  assertScope,
  loadScope,
  validateScope,
  AuthScopeError,
} from '../../build/security/auth-scope.js';

describe('assertScope', () => {
  test('passes when action target is in allow', () => {
    const scope = { allow: { channels: ['general'] } };
    expect(() => assertScope({ scope, action: { channel: 'general' } })).not.toThrow();
  });

  test('throws when action target is not in allow (default empty allow)', () => {
    const scope = { allow: {} };
    expect(() => assertScope({ scope, action: { channel: 'general' } })).toThrow(AuthScopeError);
  });

  test('throws when action target is not in allow list', () => {
    const scope = { allow: { channels: ['general'] } };
    let err;
    try {
      assertScope({ scope, action: { channel: 'random' } });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AuthScopeError);
    expect(err.reason).toBe('not_in_allow');
    expect(err.target.kind).toBe('channels');
    expect(err.target.value).toBe('random');
  });

  test('deny overrides allow', () => {
    const scope = {
      allow: { channels: ['general', 'secret'] },
      deny: { channels: ['secret'] },
    };
    expect(() => assertScope({ scope, action: { channel: 'general' } })).not.toThrow();
    let err;
    try {
      assertScope({ scope, action: { channel: 'secret' } });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AuthScopeError);
    expect(err.reason).toBe('in_deny');
  });

  test('wildcard "*" in allow grants any value', () => {
    const scope = { allow: { channels: ['*'] } };
    expect(() => assertScope({ scope, action: { channel: 'anything' } })).not.toThrow();
  });

  test('multi-field action: all fields must pass', () => {
    const scope = {
      allow: { workspaces: ['acme'], channels: ['general'] },
    };
    expect(() =>
      assertScope({ scope, action: { workspace: 'acme', channel: 'general' } }),
    ).not.toThrow();
    expect(() =>
      assertScope({ scope, action: { workspace: 'acme', channel: 'random' } }),
    ).toThrow(AuthScopeError);
  });

  test('empty action throws no_action_specified', () => {
    const scope = { allow: { channels: ['*'] } };
    let err;
    try {
      assertScope({ scope, action: {} });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AuthScopeError);
    expect(err.reason).toBe('no_action_specified');
  });

  test('default empty allow blocks every action', () => {
    const scope = { allow: {} };
    expect(() => assertScope({ scope, action: { channel: 'x' } })).toThrow();
    expect(() => assertScope({ scope, action: { workspace: 'x' } })).toThrow();
    expect(() => assertScope({ scope, action: { account: 'x' } })).toThrow();
  });
});

describe('validateScope', () => {
  test('accepts minimal valid config', () => {
    expect(validateScope({ allow: {} })).toEqual({ allow: {} });
  });

  test('accepts full config with deny', () => {
    const cfg = {
      allow: { channels: ['a', 'b'] },
      deny: { channels: ['c'] },
    };
    expect(validateScope(cfg)).toEqual(cfg);
  });

  test('rejects missing allow', () => {
    expect(() => validateScope({})).toThrow(/allow/);
  });

  test('rejects non-string array members', () => {
    expect(() => validateScope({ allow: { channels: [123] } })).toThrow(/string/);
  });

  test('rejects non-object input', () => {
    expect(() => validateScope(null)).toThrow();
    expect(() => validateScope('foo')).toThrow();
  });
});

describe('loadScope', () => {
  let tmpDir;
  let tmpFile;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'electromcp-scope-'));
    tmpFile = path.join(tmpDir, 'auth-scope.json');
    delete process.env.ELECTROMCP_AUTH_SCOPE;
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    delete process.env.ELECTROMCP_AUTH_SCOPE;
  });

  test('returns default empty allow when no config exists', () => {
    // Use a fake non-existent path via env so cwd lookup returns nothing.
    process.env.ELECTROMCP_AUTH_SCOPE = path.join(tmpDir, 'does-not-exist.json');
    const scope = loadScope();
    expect(scope).toEqual({ allow: {} });
  });

  test('loads from explicit configPath', () => {
    fs.writeFileSync(tmpFile, JSON.stringify({ allow: { channels: ['a'] } }));
    const scope = loadScope(tmpFile);
    expect(scope.allow.channels).toEqual(['a']);
  });

  test('loads from ELECTROMCP_AUTH_SCOPE env var', () => {
    fs.writeFileSync(tmpFile, JSON.stringify({ allow: { workspaces: ['acme'] } }));
    process.env.ELECTROMCP_AUTH_SCOPE = tmpFile;
    const scope = loadScope();
    expect(scope.allow.workspaces).toEqual(['acme']);
  });

  test('throws on malformed JSON', () => {
    fs.writeFileSync(tmpFile, '{ not json');
    expect(() => loadScope(tmpFile)).toThrow();
  });
});

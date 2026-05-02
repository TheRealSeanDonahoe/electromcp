// ---------------------------------------------------------------------------
// `electromcp-cli init` tests (Track 2 — v1.0)
// ---------------------------------------------------------------------------
//
// Drives the compiled `runInit` directly against a tmpdir per test. No
// subprocess spawn, no MCP transport — just file writes against an isolated
// directory and JSON.parse round-trips on the output.
// ---------------------------------------------------------------------------

import { runInit } from '../build/cli/commands/init.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';

describe('electromcp init', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'electromcp-init-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('writes .mcp.json with electromcp server entry', async () => {
    const result = await runInit({ cwd: tmpDir, ai: 'claude', yes: true, recipes: [] });
    const cfg = JSON.parse(fs.readFileSync(path.join(tmpDir, '.mcp.json'), 'utf8'));
    expect(cfg.mcpServers.electromcp).toEqual({ command: 'npx', args: ['electromcp'] });
    expect(result.filesWritten).toContain(path.join(tmpDir, '.mcp.json'));
  });

  test('writes sample test file', async () => {
    await runInit({ cwd: tmpDir, ai: 'claude', yes: true, recipes: [] });
    const test = fs.readFileSync(
      path.join(tmpDir, 'tests', 'electromcp-sample.test.js'),
      'utf8',
    );
    expect(test).toContain("import { _electron as electron }");
    // The literal string 'app_launch' appears in the comment header so users
    // can grep their generated file back to the docs.
    expect(test).toContain('app_launch');
  });

  test('writes recipe scope config when recipes requested (and only requested ones)', async () => {
    await runInit({ cwd: tmpDir, ai: 'claude', yes: true, recipes: ['slack', 'discord'] });
    const scopePath = path.join(tmpDir, 'electromcp-scope.json');
    const scope = JSON.parse(fs.readFileSync(scopePath, 'utf8'));
    expect(scope.slack).toBeDefined();
    expect(scope.discord).toBeDefined();
    // notion + linear were NOT requested → must not appear.
    expect(scope.notion).toBeUndefined();
    expect(scope.linear).toBeUndefined();
    expect(scope.slack.allow.workspaces).toEqual([]);
    expect(scope.slack.mode).toBe('readonly');
    expect(scope.slack.pii).toBe('redact');
  });

  test('omits scope file entirely when no recipes requested', async () => {
    const result = await runInit({ cwd: tmpDir, ai: 'claude', yes: true, recipes: [] });
    expect(fs.existsSync(path.join(tmpDir, 'electromcp-scope.json'))).toBe(false);
    expect(
      result.filesWritten.some((p) => p.endsWith('electromcp-scope.json')),
    ).toBe(false);
  });

  test('does not overwrite existing .mcp.json without --force', async () => {
    fs.writeFileSync(path.join(tmpDir, '.mcp.json'), '{"existing":true}');
    await expect(
      runInit({ cwd: tmpDir, ai: 'claude', yes: true, recipes: [] }),
    ).rejects.toThrow(/already exists/);
    // Original file must be untouched.
    const cfg = JSON.parse(fs.readFileSync(path.join(tmpDir, '.mcp.json'), 'utf8'));
    expect(cfg).toEqual({ existing: true });
  });

  test('merges into existing .mcp.json with --force (other servers preserved)', async () => {
    fs.writeFileSync(
      path.join(tmpDir, '.mcp.json'),
      JSON.stringify({ mcpServers: { other: { command: 'foo' } } }),
    );
    await runInit({
      cwd: tmpDir,
      ai: 'claude',
      yes: true,
      recipes: [],
      force: true,
    });
    const cfg = JSON.parse(fs.readFileSync(path.join(tmpDir, '.mcp.json'), 'utf8'));
    expect(cfg.mcpServers.other).toBeDefined();
    expect(cfg.mcpServers.other.command).toBe('foo');
    expect(cfg.mcpServers.electromcp).toEqual({ command: 'npx', args: ['electromcp'] });
  });
});

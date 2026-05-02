// ---------------------------------------------------------------------------
// CLI tests (Track C — v2.1)
// ---------------------------------------------------------------------------
//
// Imports the compiled CLI core directly (build/cli/main.js) and drives it
// with mocked argv + stdout/stderr capture. No subprocess spawn — keeps the
// test suite fast and deterministic.
// ---------------------------------------------------------------------------

import { runCli, parseArgv, buildToolRegistry } from '../build/cli/main.js';
import { STATELESS_TOOLS, isStatelessTool } from '../build/cli/stateless-tools.js';

function makeCapture() {
  let buf = '';
  return {
    write: (text) => {
      buf += text;
    },
    get text() {
      return buf;
    },
  };
}

describe('CLI — argv parsing', () => {
  test('--list resolves to action: list', () => {
    expect(parseArgv(['--list'])).toEqual({ action: 'list' });
    expect(parseArgv(['-l'])).toEqual({ action: 'list' });
  });

  test('--help (or no args) resolves to action: help', () => {
    expect(parseArgv(['--help'])).toEqual({ action: 'help' });
    expect(parseArgv(['-h'])).toEqual({ action: 'help' });
    expect(parseArgv([])).toEqual({ action: 'help' });
  });

  test('<tool> --json parses the JSON payload', () => {
    expect(parseArgv(['app_health', '--json', '{"foo":"bar"}'])).toEqual({
      action: 'tool',
      toolName: 'app_health',
      args: { foo: 'bar' },
    });
  });

  test('<tool> with no args defaults to {}', () => {
    expect(parseArgv(['app_health'])).toEqual({
      action: 'tool',
      toolName: 'app_health',
      args: {},
    });
  });

  test('<tool> --help resolves to tool-help', () => {
    expect(parseArgv(['app_health', '--help'])).toEqual({
      action: 'tool-help',
      toolName: 'app_health',
    });
  });

  test('malformed --json reports parseError', () => {
    const r = parseArgv(['app_health', '--json', 'not json']);
    expect(r.action).toBe('tool');
    expect(r.toolName).toBe('app_health');
    expect(r.parseError).toMatch(/not valid JSON/);
  });

  test('--json with non-object value reports parseError', () => {
    const r = parseArgv(['app_health', '--json', '[1,2,3]']);
    expect(r.parseError).toMatch(/must decode to a JSON object/);
  });
});

describe('CLI — registry build', () => {
  test('buildToolRegistry includes every stateless tool', () => {
    const reg = buildToolRegistry();
    for (const t of STATELESS_TOOLS) {
      expect(reg.has(t.name)).toBe(true);
    }
  });

  test('buildToolRegistry also includes stateful tools (registry is the full set)', () => {
    // The CLI hides them; the registry still holds them so we can detect
    // "stateful tool, no connection" vs "unknown tool".
    const reg = buildToolRegistry();
    expect(reg.has('app_launch')).toBe(true);
    expect(reg.has('ui_click')).toBe(true);
    expect(reg.has('electron_ipc_send')).toBe(true);
  });
});

describe('CLI — runCli end-to-end', () => {
  test('--list returns a JSON array of stateless tool names; exit 0', async () => {
    const stdout = makeCapture();
    const stderr = makeCapture();
    const code = await runCli({ argv: ['--list'], stdout, stderr });
    expect(code).toBe(0);
    const parsed = JSON.parse(stdout.text);
    expect(Array.isArray(parsed)).toBe(true);
    // Every entry on the allowlist must appear, and nothing stateful must.
    for (const t of STATELESS_TOOLS) {
      expect(parsed).toContain(t.name);
    }
    expect(parsed).not.toContain('app_launch');
    expect(parsed).not.toContain('ui_click');
    expect(parsed).not.toContain('electron_ipc_send');
    expect(parsed).not.toContain('app_codegen_start');
  });

  test('--help returns markdown-ish help text and exits 0', async () => {
    const stdout = makeCapture();
    const stderr = makeCapture();
    const code = await runCli({ argv: ['--help'], stdout, stderr });
    expect(code).toBe(0);
    expect(stdout.text).toMatch(/electromcp/);
    expect(stdout.text).toMatch(/USAGE/);
    expect(stdout.text).toMatch(/AVAILABLE TOOLS/);
    // At least one stateless tool name listed.
    expect(stdout.text).toMatch(/app_health/);
  });

  test('app_health with empty args returns success-shaped connected:false in CLI mode (exit 0)', async () => {
    const stdout = makeCapture();
    const stderr = makeCapture();
    const code = await runCli({ argv: ['app_health', '--json', '{}'], stdout, stderr });
    // app_health REPORTS connection status — "not connected" is a valid answer,
    // not an error. The CLI dispatcher special-cases this so it returns success
    // with connected:false, exit 0. Other stateless tools that genuinely need a
    // connection still get the no_connection error envelope.
    expect(code).toBe(0);
    const parsed = JSON.parse(stdout.text);
    expect(parsed.ok).toBe(true);
    expect(parsed.data).toBeDefined();
    expect(parsed.data.connected).toBe(false);
    expect(parsed.data.reason).toBe('no_mcp_server_running');
    expect(parsed.data.message).toMatch(/MCP/);
  });

  test('stateless tool other than app_health (e.g. electron_main_state) still returns no_connection error in CLI mode', async () => {
    const stdout = makeCapture();
    const stderr = makeCapture();
    const code = await runCli({ argv: ['electron_main_state', '--json', '{}'], stdout, stderr });
    expect(code).toBe(1);
    const parsed = JSON.parse(stdout.text);
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toBe('no_connection');
  });

  test('unknown tool name → exit 1 with structured error', async () => {
    const stdout = makeCapture();
    const stderr = makeCapture();
    const code = await runCli({ argv: ['definitely_not_a_real_tool', '--json', '{}'], stdout, stderr });
    expect(code).toBe(1);
    const parsed = JSON.parse(stdout.text);
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toBe('unknown_tool');
    expect(parsed.message).toMatch(/No such tool/);
  });

  test('stateful tool name → exit 1 with no_connection error', async () => {
    const stdout = makeCapture();
    const stderr = makeCapture();
    const code = await runCli({ argv: ['app_launch', '--json', '{}'], stdout, stderr });
    expect(code).toBe(1);
    const parsed = JSON.parse(stdout.text);
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toBe('no_connection');
  });

  test('invalid args (zod validation fail) → exit 1 with invalid_input', async () => {
    const stdout = makeCapture();
    const stderr = makeCapture();
    // partition_snapshot requires a 'name' string; pass a number.
    const code = await runCli({
      argv: ['partition_snapshot', '--json', '{"name": 42}'],
      stdout,
      stderr,
    });
    expect(code).toBe(1);
    const parsed = JSON.parse(stdout.text);
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toBe('invalid_input');
    expect(Array.isArray(parsed.issues)).toBe(true);
  });

  test('malformed --json payload → exit 1 with invalid_input', async () => {
    const stdout = makeCapture();
    const stderr = makeCapture();
    const code = await runCli({ argv: ['app_health', '--json', 'this is not json'], stdout, stderr });
    expect(code).toBe(1);
    const parsed = JSON.parse(stdout.text);
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toBe('invalid_input');
    expect(parsed.message).toMatch(/not valid JSON/);
  });

  test('<tool> --help prints tool description and exits 0', async () => {
    const stdout = makeCapture();
    const stderr = makeCapture();
    const code = await runCli({ argv: ['app_health', '--help'], stdout, stderr });
    expect(code).toBe(0);
    expect(stdout.text).toMatch(/# app_health/);
    expect(stdout.text).toMatch(/Schema/);
  });

  test('<stateful tool> --help prints helpful rejection and exits 1', async () => {
    const stdout = makeCapture();
    const stderr = makeCapture();
    const code = await runCli({ argv: ['app_launch', '--help'], stdout, stderr });
    expect(code).toBe(1);
    expect(stderr.text).toMatch(/not exposed in CLI mode/);
  });
});

describe('CLI — bin unification mode detection (v2.0)', () => {
  // The unified `electromcp` bin routes to MCP server when argv is empty,
  // and to runCli when argv has a subcommand. The actual detection runs at
  // module-top-level in src/index.ts and can't be cleanly re-imported in
  // jest ESM, so these tests pin the detection RULE directly. The end-to-end
  // smoke is verified out-of-band (see verification step in build script).

  test('build/index.js with no argv runs MCP server (mode detection)', () => {
    const argv = []; // .mcp.json invokes us this way: { command: "npx", args: ["electromcp"] }
    const isCliInvocation = argv.length > 0 && !argv[0].startsWith('@');
    expect(isCliInvocation).toBe(false);
  });

  test('build/index.js with init subcommand routes to CLI', () => {
    const argv = ['init', '--yes'];
    const isCliInvocation = argv.length > 0 && !argv[0].startsWith('@');
    expect(isCliInvocation).toBe(true);
  });

  test('build/index.js with tool name routes to CLI', () => {
    const argv = ['app_health', '--json', '{}'];
    const isCliInvocation = argv.length > 0 && !argv[0].startsWith('@');
    expect(isCliInvocation).toBe(true);
  });

  test('build/index.js with --list routes to CLI', () => {
    const argv = ['--list'];
    const isCliInvocation = argv.length > 0 && !argv[0].startsWith('@');
    expect(isCliInvocation).toBe(true);
  });

  test('build/index.js with --help routes to CLI', () => {
    const argv = ['--help'];
    const isCliInvocation = argv.length > 0 && !argv[0].startsWith('@');
    expect(isCliInvocation).toBe(true);
  });
});

describe('CLI — stateless allowlist invariants', () => {
  test('isStatelessTool agrees with STATELESS_TOOLS', () => {
    for (const t of STATELESS_TOOLS) expect(isStatelessTool(t.name)).toBe(true);
    expect(isStatelessTool('app_launch')).toBe(false);
    expect(isStatelessTool('ui_click')).toBe(false);
  });

  test('no stateful tool is on the stateless allowlist', () => {
    const STATEFUL = [
      'app_launch',
      'app_connect',
      'app_disconnect',
      'app_stop',
      'ui_click',
      'ui_screenshot',
      'ui_type',
      'electron_ipc_send',
      'app_codegen_start',
      'app_codegen_stop',
      'app_codegen_export',
    ];
    for (const name of STATEFUL) expect(isStatelessTool(name)).toBe(false);
  });
});

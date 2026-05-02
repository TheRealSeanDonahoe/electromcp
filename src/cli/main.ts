// ---------------------------------------------------------------------------
// CLI core (Track C — v2.1)
// ---------------------------------------------------------------------------
//
// Pure module: no side effects on import. Exposes:
//   - buildToolRegistry(): collects every server-registered tool by replaying
//     the same register*() calls used by `src/index.ts` against a stub server.
//   - runCli(argv, stdout, stderr): the main CLI entry. Parses argv, dispatches
//     to the named tool, returns an exit code. Used by `src/cli/index.ts` for
//     the bin entry AND by tests/cli.test.js for assertion-based testing
//     without subprocess spawn.
//
// Why a stub server: the existing register*() functions accept a `Server` shape
// with a `.tool(name, description, schema, handler)` method. A stub that just
// records calls into a map gives us the full tool registry without coupling to
// the McpServer SDK. This avoids touching `src/index.ts` at all.
// ---------------------------------------------------------------------------

import { z, ZodError, ZodObject } from 'zod';
import type { ZodRawShape } from 'zod';
import { Telemetry } from '../telemetry.js';
import { ClassifiedError } from '../errors.js';

import { registerLifecycleTools } from '../tools/lifecycle.js';
import { registerVisualTools } from '../tools/visual.js';
import { registerInteractionTools } from '../tools/interaction.js';
import { registerDebugTools } from '../tools/debug.js';
import { registerTestTools } from '../tools/tests.js';
import { registerWindowTools } from '../tools/windows.js';
import { registerElectronTools } from '../tools/electron.js';
import { registerIpcInvokeTools } from '../tools/ipc-invoke.js';
import { registerBatchTools } from '../tools/batch.js';
import { registerNetworkTools } from '../tools/network.js';
import { registerCodegenTools } from '../tools/codegen.js';
import { registerEnvironmentTools } from '../tools/environment.js';
import { registerUpdateTools } from '../tools/update.js';
import { registerPerfTools } from '../tools/perf.js';
import { registerDeeplinkTools } from '../tools/deeplink.js';
import { registerSugarTools } from '../tools/sugar.js';
import { registerMainStateTools } from '../tools/main-state.js';
import { registerStubTools } from '../tools/stubs.js';
import { registerIpcObserveTools } from '../tools/ipc-observe.js';
import { registerPartitionTools } from '../tools/partitions.js';
import { registerAttachByNameTools } from '../tools/attach-by-name.js';
import { registerBrowserViewTools } from '../tools/browserview.js';

import {
  STATELESS_TOOLS,
  isStatelessTool,
  getStatelessTool,
} from './stateless-tools.js';
import {
  runInit,
  type InitOptions,
  type SupportedAi,
  type SupportedRecipe,
} from './commands/init.js';

// ---------------------------------------------------------------------------
// Tool registry
// ---------------------------------------------------------------------------

export interface ToolDefinition {
  name: string;
  description: string;
  /** The raw zod shape (object of fields). Always wrapped in z.object before validating. */
  rawShape: ZodRawShape;
  handler: (args: unknown) => Promise<unknown>;
}

type StubServer = {
  tool: (
    name: string,
    description: string,
    schema: unknown,
    handler: (args: unknown) => Promise<unknown>,
  ) => void;
};

/**
 * Replay the same registration sequence that `src/index.ts` performs, but
 * against a stub server that just collects definitions into a Map. This gives
 * us the complete registry without booting the MCP transport or coupling to
 * the SDK.
 */
export function buildToolRegistry(): Map<string, ToolDefinition> {
  const registry = new Map<string, ToolDefinition>();

  const stub: StubServer = {
    tool: (name, description, schema, handler) => {
      // Schemas are zod RawShapes (object of fields) per the existing pattern.
      const rawShape = (schema ?? {}) as ZodRawShape;
      registry.set(name, { name, description, rawShape, handler });
    },
  };

  // Telemetry instance is required by the register*() signatures but the CLI
  // path does not write to disk on failure — Telemetry itself is fail-soft.
  const telemetry = new Telemetry();

  registerLifecycleTools(stub, telemetry);
  registerVisualTools(stub, telemetry);
  registerInteractionTools(stub, telemetry);
  registerDebugTools(stub, telemetry);
  registerTestTools(stub, telemetry);
  registerWindowTools(stub, telemetry);
  registerElectronTools(stub, telemetry);
  registerIpcInvokeTools(stub, telemetry);
  registerBatchTools(stub, telemetry);
  registerNetworkTools(stub, telemetry);
  registerCodegenTools(stub, telemetry);
  registerEnvironmentTools(stub, telemetry);
  registerUpdateTools(stub, telemetry);
  registerPerfTools(stub, telemetry);
  registerDeeplinkTools(stub, telemetry);
  registerSugarTools(stub, telemetry);
  registerMainStateTools(stub, telemetry);
  registerStubTools(stub, telemetry);
  registerIpcObserveTools(stub, telemetry);
  registerPartitionTools(stub, telemetry);
  registerAttachByNameTools(stub, telemetry);
  registerBrowserViewTools(stub, telemetry);

  return registry;
}

// ---------------------------------------------------------------------------
// argv parsing
// ---------------------------------------------------------------------------

export interface ParsedArgv {
  /** Action to perform. `tool` means invoke a named tool. */
  action: 'list' | 'help' | 'tool' | 'tool-help';
  toolName?: string;
  /** Parsed JSON payload if `--json` was provided. */
  args?: Record<string, unknown>;
  /** Raw error from argv parsing (e.g. malformed JSON). */
  parseError?: string;
}

/**
 * Parse the user-facing argv (without node + script). Recognized forms:
 *   electromcp --list
 *   electromcp --help
 *   electromcp <tool>            → tool-help (no --json given)
 *   electromcp <tool> --help     → tool-help
 *   electromcp <tool> --json '{...}'
 */
export function parseArgv(argv: string[]): ParsedArgv {
  if (argv.length === 0) return { action: 'help' };

  const first = argv[0];
  if (first === '--list' || first === '-l') return { action: 'list' };
  if (first === '--help' || first === '-h') return { action: 'help' };

  // Anything that starts with `--` at position 0 (other than the two above)
  // is unknown — treat as help (with a hint).
  if (first.startsWith('--')) {
    return { action: 'help', parseError: `Unknown flag: ${first}` };
  }

  const toolName = first;
  const rest = argv.slice(1);

  // `electromcp <tool> --help`
  if (rest[0] === '--help' || rest[0] === '-h') {
    return { action: 'tool-help', toolName };
  }

  // `electromcp <tool>` with no args defaults to {} (some tools take no input)
  if (rest.length === 0) {
    return { action: 'tool', toolName, args: {} };
  }

  // `electromcp <tool> --json '<payload>'`
  if (rest[0] === '--json') {
    if (rest.length < 2) {
      return {
        action: 'tool',
        toolName,
        parseError: '--json flag requires a value (a JSON object string).',
      };
    }
    const raw = rest[1];
    try {
      const parsed = JSON.parse(raw);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {
          action: 'tool',
          toolName,
          parseError: '--json value must decode to a JSON object.',
        };
      }
      return { action: 'tool', toolName, args: parsed as Record<string, unknown> };
    } catch (err) {
      return {
        action: 'tool',
        toolName,
        parseError: `--json value is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  return {
    action: 'tool',
    toolName,
    parseError: `Unrecognized argument: ${rest[0]}. Expected --json or --help.`,
  };
}

// ---------------------------------------------------------------------------
// Result extraction
// ---------------------------------------------------------------------------

/**
 * MCP tools return ToolResult: `{ content: [{ type: 'text', text: '...' }], isError? }`.
 * For CLI consumers we want the inner JSON payload (so it's `jq`-friendly),
 * plus a top-level `ok` flag and the optional `isError` from the result.
 */
function extractResult(raw: unknown): { ok: boolean; data: unknown; isError: boolean } {
  if (raw && typeof raw === 'object' && 'content' in raw) {
    const r = raw as { content?: Array<{ type?: string; text?: string }>; isError?: boolean };
    const isError = r.isError === true;
    const first = Array.isArray(r.content) ? r.content[0] : undefined;
    if (first && first.type === 'text' && typeof first.text === 'string') {
      try {
        return { ok: !isError, data: JSON.parse(first.text), isError };
      } catch {
        return { ok: !isError, data: first.text, isError };
      }
    }
    return { ok: !isError, data: r.content ?? null, isError };
  }
  return { ok: true, data: raw, isError: false };
}

// ---------------------------------------------------------------------------
// CLI entry
// ---------------------------------------------------------------------------

export interface RunCliOptions {
  /** Defaults to process.argv.slice(2) when omitted. */
  argv?: string[];
  stdout?: { write(text: string): void };
  stderr?: { write(text: string): void };
  /** Inject a registry — primarily for tests. Defaults to buildToolRegistry(). */
  registry?: Map<string, ToolDefinition>;
}

const NO_CONNECTION_PAYLOAD = {
  ok: false,
  error: 'no_connection',
  message:
    'CLI mode requires a running MCP server. This tool is stateful — use it via your MCP client (Claude Desktop / Cursor / etc.).',
};

// Special-case envelope for app_health when invoked from a fresh CLI process.
// app_health's purpose is to REPORT connection status — including the case
// "I am not connected". So in CLI mode (no live MCP-server-managed connection)
// it returns success-shaped data with connected:false rather than an error.
const APP_HEALTH_NO_CONNECTION_PAYLOAD = {
  ok: true,
  data: {
    connected: false,
    reason: 'no_mcp_server_running',
    message:
      'CLI mode runs in a fresh process — to ping a live MCP-driven Electron app, use app_health via your MCP client (Claude Desktop / Cursor / etc.)',
  },
};

/**
 * Detect "no connection" failures from a tool result. A tool that genuinely
 * needs a connection but has none will return a ClassifiedError-shaped payload
 * with category 'not_connected' or 'connection'. We re-shape that into the
 * canonical CLI no_connection envelope so the surface is uniform.
 */
function isNoConnectionPayload(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  if (typeof d.error !== 'string') return false;
  return d.error === 'not_connected' || d.error === 'connection';
}

function renderHelp(stdout: { write(text: string): void }, parseError?: string): void {
  if (parseError) stdout.write(`# ${parseError}\n\n`);
  stdout.write(
    [
      'electromcp — CLI mirror of the ElectronMCP MCP server',
      '',
      'USAGE',
      '  electromcp <tool> --json \'{"key":"value"}\'',
      '  electromcp <tool>                # invoke with empty args ({})',
      '  electromcp <tool> --help         # show schema for a single tool',
      '  electromcp --list                # JSON list of available tool names',
      '  electromcp --help                # this message',
      '',
      'COMMANDS',
      '  init [--yes] [--ai <id>] [--with-recipes a,b] [--force]',
      '      Scaffold .mcp.json + sample test + recipe scope into the cwd.',
      '',
      'AVAILABLE TOOLS (stateless subset — v2.1)',
    ].join('\n') + '\n',
  );
  for (const t of STATELESS_TOOLS) {
    stdout.write(`  ${t.name}\n      ${t.rationale}\n`);
  }
  stdout.write(
    '\nNOTE: stateful tools (app_launch, ui_*, electron_ipc_*, etc.) are intentionally\nNOT exposed in CLI mode. Use them via an MCP client. Daemon-mode CLI is v2.2.\n',
  );
}

// ---------------------------------------------------------------------------
// `init` command (CLI-only — not an MCP tool)
// ---------------------------------------------------------------------------
//
// `init` is a CLI subcommand (scaffolds files into the cwd), not a server-
// side tool. It bypasses the stateless-tool registry entirely and writes its
// own JSON envelope. Lives next to runCli rather than inside it so the parsing
// stays testable in isolation if we ever want to.
// ---------------------------------------------------------------------------

const SUPPORTED_AIS: ReadonlySet<SupportedAi> = new Set([
  'claude',
  'cursor',
  'codex',
  'gemini',
  'copilot',
]);
const SUPPORTED_RECIPES: ReadonlySet<SupportedRecipe> = new Set([
  'slack',
  'discord',
  'notion',
  'linear',
]);

interface InitArgvParseResult {
  options?: InitOptions;
  error?: string;
}

export function parseInitArgv(rest: string[], cwd: string): InitArgvParseResult {
  const yes = rest.includes('--yes') || rest.includes('-y');
  const force = rest.includes('--force');

  const aiIdx = rest.indexOf('--ai');
  const aiRaw = aiIdx >= 0 ? rest[aiIdx + 1] : 'claude';
  if (!aiRaw) {
    return { error: '--ai requires a value (one of: claude, cursor, codex, gemini, copilot)' };
  }
  if (!SUPPORTED_AIS.has(aiRaw as SupportedAi)) {
    return {
      error: `--ai value '${aiRaw}' is not supported. Use one of: claude, cursor, codex, gemini, copilot`,
    };
  }

  const recipesIdx = rest.indexOf('--with-recipes');
  let recipes: SupportedRecipe[] = [];
  if (recipesIdx >= 0) {
    const raw = rest[recipesIdx + 1];
    if (!raw) {
      return { error: '--with-recipes requires a comma-separated value (e.g. slack,discord)' };
    }
    const parts = raw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const p of parts) {
      if (!SUPPORTED_RECIPES.has(p as SupportedRecipe)) {
        return {
          error: `--with-recipes contains unsupported entry '${p}'. Supported: slack, discord, notion, linear`,
        };
      }
    }
    recipes = parts as SupportedRecipe[];
  }

  return {
    options: {
      cwd,
      ai: aiRaw as SupportedAi,
      yes,
      recipes,
      force,
    },
  };
}

async function dispatchInit(
  argv: string[],
  stdout: { write(text: string): void },
): Promise<number> {
  const parsed = parseInitArgv(argv.slice(1), process.cwd());
  if (parsed.error) {
    stdout.write(JSON.stringify({ ok: false, error: 'invalid_input', message: parsed.error }) + '\n');
    return 1;
  }
  try {
    const result = await runInit(parsed.options!);
    stdout.write(
      JSON.stringify({ ok: true, data: { filesWritten: result.filesWritten } }) + '\n',
    );
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const error = /already exists/.test(message) ? 'already_exists' : 'init_failed';
    stdout.write(JSON.stringify({ ok: false, error, message }) + '\n');
    return 1;
  }
}

function renderToolHelp(
  stdout: { write(text: string): void },
  stderr: { write(text: string): void },
  registry: Map<string, ToolDefinition>,
  toolName: string,
): number {
  if (!isStatelessTool(toolName)) {
    stderr.write(
      `Tool '${toolName}' is not exposed in CLI mode. Run 'electromcp --list' for the full list.\n`,
    );
    return 1;
  }
  const def = registry.get(toolName);
  if (!def) {
    stderr.write(`Tool '${toolName}' not registered.\n`);
    return 1;
  }
  const meta = getStatelessTool(toolName);
  stdout.write(`# ${toolName}\n\n${def.description}\n\n`);
  if (meta) stdout.write(`CLI rationale: ${meta.rationale}\n\n`);
  stdout.write('Schema (zod fields):\n');
  for (const [field, schema] of Object.entries(def.rawShape)) {
    // Zod schemas have ._def.description / .isOptional() in v3, but probing the
    // raw shape consistently across versions is brittle. Use a best-effort
    // textual hint via toString on the inner type when available.
    const zs = schema as { isOptional?: () => boolean; description?: string };
    const optional = typeof zs.isOptional === 'function' && zs.isOptional() ? ' (optional)' : '';
    const desc = zs.description ? ` — ${zs.description}` : '';
    stdout.write(`  - ${field}${optional}${desc}\n`);
  }
  return 0;
}

export async function runCli(opts: RunCliOptions = {}): Promise<number> {
  const argv = opts.argv ?? process.argv.slice(2);
  const stdout = opts.stdout ?? { write: (s: string) => process.stdout.write(s) };
  const stderr = opts.stderr ?? { write: (s: string) => process.stderr.write(s) };
  const registry = opts.registry ?? buildToolRegistry();

  const parsed = parseArgv(argv);

  // --list → JSON array of CLI-exposed tool names. Always exit 0.
  if (parsed.action === 'list') {
    const names = STATELESS_TOOLS.map((t) => t.name);
    stdout.write(JSON.stringify(names) + '\n');
    return 0;
  }

  // --help (or no args) → markdown-ish help text.
  if (parsed.action === 'help') {
    renderHelp(stdout, parsed.parseError);
    // Exit 1 if the user passed an unknown flag; otherwise 0.
    return parsed.parseError ? 1 : 0;
  }

  // <tool> --help → per-tool schema dump.
  if (parsed.action === 'tool-help') {
    // `init` is a CLI subcommand, not a registered tool — print its own help.
    if (parsed.toolName === 'init') {
      stdout.write(
        [
          '# init',
          '',
          'Scaffold a new ElectroMCP project into the current working directory.',
          '',
          'USAGE',
          '  electromcp-cli init [--yes] [--ai <id>] [--with-recipes a,b] [--force]',
          '',
          'FLAGS',
          '  --yes, -y            Skip interactive prompts (no prompts in v1.0; flag reserved).',
          '  --ai <id>            Target AI client. One of: claude, cursor, codex, gemini, copilot.',
          '                       Default: claude.',
          '  --with-recipes <l>   Comma-separated recipe scope to write (slack, discord, notion, linear).',
          '  --force              Merge into an existing .mcp.json instead of refusing.',
          '',
          'WRITES',
          '  .mcp.json',
          '  tests/electromcp-sample.test.js',
          '  electromcp-scope.json   (only when --with-recipes is given)',
        ].join('\n') + '\n',
      );
      return 0;
    }
    return renderToolHelp(stdout, stderr, registry, parsed.toolName!);
  }

  // <tool> [--json ...] → invoke
  const toolName = parsed.toolName!;

  // `init` is a CLI subcommand, not an MCP tool. Branch out before the
  // tool-registry gating so it doesn't get rejected as "unknown_tool".
  // It re-parses its own flags (--yes, --force, --ai, --with-recipes) from
  // the raw argv since they aren't expressible via --json.
  if (toolName === 'init') {
    return dispatchInit(argv, stdout);
  }

  if (parsed.parseError) {
    const payload = { ok: false, error: 'invalid_input', message: parsed.parseError };
    stdout.write(JSON.stringify(payload) + '\n');
    return 1;
  }

  // Stateful tool? Reject with the canonical no_connection envelope.
  if (!isStatelessTool(toolName)) {
    if (!registry.has(toolName)) {
      // Not in the registry at all — unknown tool, distinct error code.
      const payload = {
        ok: false,
        error: 'unknown_tool',
        message: `No such tool: '${toolName}'. Run 'electromcp --list' for available tools.`,
      };
      stdout.write(JSON.stringify(payload) + '\n');
      return 1;
    }
    stdout.write(JSON.stringify(NO_CONNECTION_PAYLOAD) + '\n');
    return 1;
  }

  const def = registry.get(toolName);
  if (!def) {
    const payload = {
      ok: false,
      error: 'unknown_tool',
      message: `Tool '${toolName}' is on the CLI allowlist but not registered. This is a bug.`,
    };
    stdout.write(JSON.stringify(payload) + '\n');
    return 1;
  }

  // Validate args against the zod object schema before invoking.
  const schema: ZodObject<ZodRawShape> = z.object(def.rawShape);
  const validated = schema.safeParse(parsed.args ?? {});
  if (!validated.success) {
    const payload = {
      ok: false,
      error: 'invalid_input',
      message: 'Argument validation failed.',
      issues: (validated.error as ZodError).issues,
    };
    stdout.write(JSON.stringify(payload) + '\n');
    return 1;
  }

  // Invoke the handler. Tool handlers are wired to `errorResult` internally —
  // they should never throw, but defensively wrap anyway.
  let raw: unknown;
  try {
    raw = await def.handler(validated.data);
  } catch (err) {
    const payload =
      err instanceof ClassifiedError
        ? { ok: false, ...err.toErrorPayload() }
        : {
            ok: false,
            error: 'unknown',
            message: err instanceof Error ? err.message : String(err),
          };
    stdout.write(JSON.stringify(payload) + '\n');
    return 1;
  }

  const extracted = extractResult(raw);

  // Special case: app_health REPORTS connection status — "not connected" is a
  // valid answer, not an error. Short-circuit no_connection results into a
  // success envelope BEFORE the generic no_connection rewrite path. Other
  // stateless tools that genuinely require a connection keep the error path.
  if (toolName === 'app_health' && extracted.isError && isNoConnectionPayload(extracted.data)) {
    stdout.write(JSON.stringify(APP_HEALTH_NO_CONNECTION_PAYLOAD) + '\n');
    return 0;
  }

  // Re-shape no_connection-style results into the canonical CLI envelope so
  // operators see a consistent error code regardless of which tool produced it.
  if (extracted.isError && isNoConnectionPayload(extracted.data)) {
    stdout.write(JSON.stringify(NO_CONNECTION_PAYLOAD) + '\n');
    return 1;
  }

  if (extracted.isError) {
    const wrapped = { ok: false, ...(typeof extracted.data === 'object' && extracted.data !== null ? extracted.data : { data: extracted.data }) };
    stdout.write(JSON.stringify(wrapped) + '\n');
    return 1;
  }

  stdout.write(JSON.stringify({ ok: true, data: extracted.data }) + '\n');
  return 0;
}

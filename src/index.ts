#!/usr/bin/env node

// ---------------------------------------------------------------------------
// Mode detection — bin unification (v2.0)
// ---------------------------------------------------------------------------
// Single `electromcp` bin handles BOTH the MCP server (default, stdio) AND
// the CLI subcommands. Detection rule: any argv after the bin name = CLI
// mode; empty argv = MCP server mode. The empty-argv path preserves the
// v1.x .mcp.json invocation pattern { command: "npx", args: ["electromcp"] }
// used by every existing 1.2.0 consumer — DO NOT BREAK THIS.
// ---------------------------------------------------------------------------
{
  const argv = process.argv.slice(2);
  const isCliInvocation =
    argv.length > 0 &&
    !argv[0].startsWith('@'); // first token is a subcommand or flag, not an MCP-server-style stdio arg

  if (isCliInvocation) {
    const { runCli } = await import('./cli/main.js');
    const code = await runCli({ argv });
    process.exit(code);
  }
}

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Telemetry } from './telemetry.js';
import { instrument } from './tools/_format.js';
import { registerLifecycleTools } from './tools/lifecycle.js';
import { registerVisualTools } from './tools/visual.js';
import { registerInteractionTools } from './tools/interaction.js';
import { registerDebugTools } from './tools/debug.js';
import { registerTestTools } from './tools/tests.js';
import { registerWindowTools } from './tools/windows.js';
import { registerElectronTools } from './tools/electron.js';
import { registerIpcInvokeTools } from './tools/ipc-invoke.js';
import { registerBatchTools } from './tools/batch.js';
import { registerNetworkTools } from './tools/network.js';
import { registerCodegenTools } from './tools/codegen.js';
import { registerEnvironmentTools } from './tools/environment.js';
import { registerUpdateTools } from './tools/update.js';
import { registerPerfTools } from './tools/perf.js';
import { registerDeeplinkTools } from './tools/deeplink.js';
import { registerSugarTools } from './tools/sugar.js';
import { registerMainStateTools } from './tools/main-state.js';
import { registerStubTools } from './tools/stubs.js';
import { registerIpcObserveTools } from './tools/ipc-observe.js';
import { registerPartitionTools } from './tools/partitions.js';
import { registerAttachByNameTools } from './tools/attach-by-name.js';
import { registerBrowserViewTools } from './tools/browserview.js';
import { registerCompositeTools } from './tools/composite.js';

const INSTRUCTIONS = `
electromcp — tool selection guide

ALWAYS start with app_health. If it throws, call app_connect (attach to running app) or app_launch (start a new instance) before using any other tool.

VISUAL QUESTIONS (layout, design, "does it look right"):
  Use ui_screenshot to capture the current state, then ui_observe to describe or reason about it.

STRUCTURAL QUESTIONS (what elements exist, find a button, count items):
  Use ui_accessibility_snapshot first — it returns the accessibility tree and is cheaper than a screenshot. Fall back to ui_screenshot only when visual confirmation is needed.

RUNNING TESTS:
  Use test_run with the project's test command. Do not launch or close the app manually around test runs unless the test suite requires it.

DEBUGGING JS ERRORS:
  Start with app_console_logs to see renderer output. Use app_evaluate_renderer to inspect live renderer state (variables, DOM queries). Use app_evaluate_main for main-process state — requires ALLOW_MAIN_EVAL=1 set in the environment; warn the user if it is not set.

MULTI-WINDOW APPS:
  Call window_list to enumerate open windows, then window_switch to focus the correct one before interacting.

DIALOG STUBS:
  electron_stub_dialog must be called BEFORE triggering the action that opens the dialog (file open, save, message box, etc.). Calling it after the dialog is already open has no effect.

RECOMMENDED FLOW FOR FULL INTERACTION:
  1. app_health — confirm app is reachable
  2. ui_accessibility_snapshot — understand current structure
  3. ui_screenshot — only if visual confirmation is needed
  4. interact (click, type, select, etc.)
  5. ui_accessibility_snapshot or ui_screenshot — verify outcome

BATCH PLANNING:
  batch_run is for planning multi-step flows. List every step before executing. Then execute steps individually so each result can be checked before proceeding.
`;

async function main(): Promise<void> {
  const server = new McpServer(
    { name: 'electromcp', version: '2.0.0' },
    { instructions: INSTRUCTIONS }
  );

  const telemetry = new Telemetry();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const s = server as any;
  instrument(s, telemetry);

  registerLifecycleTools(s, telemetry);
  registerVisualTools(s, telemetry);
  registerInteractionTools(s, telemetry);
  registerDebugTools(s, telemetry);
  registerTestTools(s, telemetry);
  registerWindowTools(s, telemetry);
  registerElectronTools(s, telemetry);
  registerIpcInvokeTools(s, telemetry);
  registerBatchTools(s, telemetry);
  registerNetworkTools(s, telemetry);
  registerCodegenTools(s, telemetry);
  registerEnvironmentTools(s, telemetry);
  registerUpdateTools(s, telemetry);
  registerPerfTools(s, telemetry);
  registerDeeplinkTools(s, telemetry);
  registerSugarTools(s, telemetry);
  registerMainStateTools(s, telemetry);
  registerStubTools(s, telemetry);
  registerIpcObserveTools(s, telemetry);
  registerPartitionTools(s, telemetry);
  registerAttachByNameTools(s, telemetry);
  registerBrowserViewTools(s, telemetry);
  registerCompositeTools(s, telemetry);

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`Fatal: ${err}\n`);
  process.exit(1);
});

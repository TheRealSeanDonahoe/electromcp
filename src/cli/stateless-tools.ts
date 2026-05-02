// ---------------------------------------------------------------------------
// CLI stateless-tool allowlist (Track C — v2.1)
// ---------------------------------------------------------------------------
//
// The CLI surface (`electromcp <tool> --json '{}'`) exposes ONLY the subset of
// MCP tools that don't depend on a persistent in-memory connection registry
// across processes. A CLI invocation is a fresh node process: any tool that
// requires "I previously called app_launch / app_connect in this same
// conversation" cannot work — there's no persistent state.
//
// The tools below are CLI-exposed because:
//   - They either work without a connection at all (process discovery, info),
//   - Or they tolerate the absence of one and report a structured "no
//     connection" result instead of crashing.
//
// Daemon-mode CLI (a long-running `electromcp daemon` that holds connections
// across CLI invocations) is deferred to v2.2.
// ---------------------------------------------------------------------------

export interface StatelessToolEntry {
  name: string;
  /** Why the tool is on the allowlist — shown in `--help`. */
  rationale: string;
  /**
   * If true, the tool will USE a connection if one is somehow already present
   * (rare in a fresh CLI process — only happens if a recipe pre-attached) but
   * gracefully reports `no_connection` when there isn't one. If false, the
   * tool genuinely requires zero connection state.
   */
  tolerantOfNoConnection: boolean;
}

export const STATELESS_TOOLS: ReadonlyArray<StatelessToolEntry> = [
  {
    name: 'app_health',
    rationale:
      'Checks connection health. Reports a structured no_connection result when there is no live MCP-server-managed connection.',
    tolerantOfNoConnection: true,
  },
  {
    name: 'app_attach_by_name',
    rationale:
      'Scans the OS process list for a running Electron app by bundle name and reports its debug port. Pure process discovery — no prior connection needed; the attach happens in-process and is meaningful in CLI mode primarily as a discovery probe.',
    tolerantOfNoConnection: true,
  },
  {
    name: 'app_partitions',
    rationale:
      'Lists session partitions on the live ElectronApplication. Reports no_connection in CLI mode when no connection exists.',
    tolerantOfNoConnection: true,
  },
  {
    name: 'partition_snapshot',
    rationale:
      'Snapshots cookies / localStorage / IDB / SWs for a partition. Reports no_connection in CLI mode when no connection exists.',
    tolerantOfNoConnection: true,
  },
  {
    name: 'partition_assert_isolated',
    rationale:
      'Asserts two partitions do not share state. Reports no_connection in CLI mode when no connection exists.',
    tolerantOfNoConnection: true,
  },
  {
    name: 'partition_clear',
    rationale:
      'Wipes a named partition. Reports no_connection in CLI mode when no connection exists.',
    tolerantOfNoConnection: true,
  },
  {
    name: 'app_console_logs',
    rationale:
      'Reads the per-instance console-log ring buffer. In CLI mode the buffer is empty (fresh process) but the call returns a structured empty result rather than failing.',
    tolerantOfNoConnection: true,
  },
  {
    name: 'electron_main_state',
    rationale:
      'Captures a structured main-process snapshot. Reports no_connection in CLI mode when no connection exists.',
    tolerantOfNoConnection: true,
  },
];

const STATELESS_NAMES: ReadonlySet<string> = new Set(STATELESS_TOOLS.map((t) => t.name));

export function isStatelessTool(name: string): boolean {
  return STATELESS_NAMES.has(name);
}

export function getStatelessTool(name: string): StatelessToolEntry | undefined {
  return STATELESS_TOOLS.find((t) => t.name === name);
}

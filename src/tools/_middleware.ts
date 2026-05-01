// ---------------------------------------------------------------------------
// Tool middleware — instance routing + auto-window-switch (T1.2 + T1.4)
// ---------------------------------------------------------------------------
//
// Every tool handler should resolve its target instance via `resolveInstanceId`
// and (if it drives UI) call `runWithInstance` so the active BrowserWindow is
// reconciled BEFORE the handler body executes. This mirrors WDIO's
// ensureActiveWindowFocus.
//
// Key invariants:
//   - The instance registry is the single source of truth for which Electron
//     process a tool call targets. Default instanceId is 'default'.
//   - Auto-window-switch is INSTANCE-SCOPED. When the user clicks in
//     instance A, only instance A's active page is updated; instance B's
//     window registry is never inspected or mutated. This is the cross-
//     instance isolation guarantee.
//   - window_list / window_switch SKIP the auto-window-switch step because
//     they are themselves the mechanism for picking the active window.
//
// Adoption pattern for new tools (W3 agents):
//
//   server.tool('my_tool', '...',
//     {
//       // ...your fields...
//       instanceId: z.string().optional(), // <-- always include
//     },
//     async (args) => {
//       const { instanceId } = args as { instanceId?: string };
//       return runWithInstance(instanceId, { autoWindowSwitch: true }, async () => {
//         const conn = await getConnectionLive(resolveInstanceId(instanceId));
//         // ...do work...
//       });
//     });
//
// ---------------------------------------------------------------------------

import { DEFAULT_INSTANCE_ID, ensureActiveWindowFocus } from '../connection.js';
import type { ToolResult } from '../types.js';

export interface MiddlewareOptions {
  /** Reconcile the active BrowserWindow before the handler runs. Default true. */
  autoWindowSwitch?: boolean;
}

/** Coerce an optional instanceId arg to the canonical default. */
export function resolveInstanceId(id: string | undefined): string {
  return id && id.length > 0 ? id : DEFAULT_INSTANCE_ID;
}

/**
 * Run a tool handler scoped to an instance. If `autoWindowSwitch` is enabled
 * (default true), the active BrowserWindow is reconciled before the handler
 * runs — silently switches focus if the user clicked elsewhere since the
 * last call. Cross-instance isolation is enforced because
 * `ensureActiveWindowFocus` only ever inspects the named instance's pages.
 */
export async function runWithInstance(
  instanceId: string | undefined,
  opts: MiddlewareOptions,
  handler: () => Promise<ToolResult>,
): Promise<ToolResult> {
  const resolved = resolveInstanceId(instanceId);
  const auto = opts.autoWindowSwitch !== false;
  if (auto) {
    // best-effort — never let the focus probe fail the underlying tool
    await ensureActiveWindowFocus(resolved).catch(() => undefined);
  }
  return handler();
}

/** Shared zod-shape fragment for tools that accept an instanceId. */
export const INSTANCE_ID_DESCRIPTION =
  'Optional instance identifier for multi-instance / multiremote setups. Defaults to "default".';

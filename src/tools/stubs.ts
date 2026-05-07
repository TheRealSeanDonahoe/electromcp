// T3.x — Native shell stub MCP tools.
//
// Each tool installs (or operates against) a stub registered on the
// `globalThis.__electromcpStubs` namespace inside the Electron main process,
// via `electronApp.evaluate(fn, arg)`. The functions in `../stubs/*.ts` are
// designed to be self-contained so they can be passed by reference into
// evaluate() and round-trip through Playwright's structured-clone serialization.
//
// Six tools are registered here:
//   - electron_stub_menu        — install Menu spy
//   - menu_click                — invoke a menu item by path
//   - electron_stub_tray        — install Tray ctor wrapper
//   - tray_click                — synthesise a tray event
//   - electron_stub_notification— install Notification ctor wrapper
//   - notification_assert       — query the notification registry
//
// + electron_shell_open_external (T3.4 / coordinated with T2.2):
//   This tool lives here when sugar agent (T2.2) hasn't shipped one yet, OR
//   defers to it when present. For T3.x we install via the same registry
//   shape so auto-mode (T3.5) can wire it once.

import { z } from 'zod';
import { getConnection } from '../connection.js';
import { jsonResult, errorResult } from './_format.js';
import { resolveInstanceId, runWithInstance, INSTANCE_ID_DESCRIPTION } from './_middleware.js';
import {
  installMenuStubInMain,
  clickMenuInMain,
  installTrayStubInMain,
  clickTrayInMain,
  installNotificationStubInMain,
  assertNotificationInMain,
  installShellStubInMain,
  getShellCallsInMain,
} from '../stubs/index.js';
import type { Telemetry } from '../telemetry.js';
import type { ToolResult } from '../types.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type EvaluateFn<R, A> = (electron: any, arg: A) => R;

/** Run a stub function in the Electron main process, with shared error guard. */
async function evaluateInMain<R, A>(
  instanceId: string | undefined,
  fn: EvaluateFn<R, A>,
  arg: A,
): Promise<R> {
  const conn = getConnection(resolveInstanceId(instanceId));
  if (!conn.electronApp) {
    throw new Error('stub tools require launch mode (electronApp present); CDP-attach mode is unsupported');
  }
  // Playwright signature: evaluate(fn, arg). The fn source is serialised and
  // executed in the main process where `electron` is auto-supplied.
  return conn.electronApp.evaluate(
    fn as unknown as Parameters<typeof conn.electronApp.evaluate>[0],
    arg as unknown as Parameters<typeof conn.electronApp.evaluate>[1],
  ) as Promise<R>;
}

export function registerStubTools(server: Server, _telemetry: Telemetry): void {
  // -------------------------------------------------------------------------
  // T3.1 — Menu
  // -------------------------------------------------------------------------
  server.tool(
    'electron_stub_menu',
    [
      'Install a stub for Menu.setApplicationMenu / Menu.buildFromTemplate.',
      'Captures the menu template tree so menu_click can walk it. SUPPRESSES',
      'the native OS menu bar mutation (returns null without invoking the',
      'original setApplicationMenu). Idempotent. Re-arms the mode if already',
      'installed. The launch-time auto-install (when stubMode=auto) uses',
      'PASSTHROUGH instead so the user app keeps a working menu during',
      'automation; this explicit tool is for tests that need to assert the',
      'OS menu was not mutated.',
    ].join('\n'),
    {
      mode: z.enum(['auto', 'manual']).optional().default('manual')
        .describe('manual: install on demand (default). auto: tag for auto-install at launch.'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { instanceId } = args as { mode: 'auto' | 'manual'; instanceId?: string };
      return runWithInstance(instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const result = await evaluateInMain(instanceId, installMenuStubInMain, { mode: 'suppress' as const });
          return jsonResult({ stub: 'menu', ...result });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  server.tool(
    'menu_click',
    [
      'Walk the most-recently-set menu template tree and invoke the click',
      'callback for the item at `path` (e.g. "File > Save" or "View > Reload").',
      'Requires electron_stub_menu to be installed first.',
    ].join('\n'),
    {
      path: z.string().describe('Menu path delimited by ">", e.g. "File > Save".'),
      treeId: z.number().int().optional().describe('Specific tree id (defaults to most recent).'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { path, treeId, instanceId } = args as {
        path: string;
        treeId?: number;
        instanceId?: string;
      };
      return runWithInstance(instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const result = await evaluateInMain(instanceId, clickMenuInMain, { path, treeId });
          return jsonResult(result);
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  // -------------------------------------------------------------------------
  // T3.2 — Tray
  // -------------------------------------------------------------------------
  server.tool(
    'electron_stub_tray',
    [
      'Install a stub for the Tray constructor. Tracks every Tray instance and',
      'every event listener attached via .on()/.once(). The native tray icon',
      'is suppressed (no-op) so headless CI does not fail on missing display.',
      'Idempotent.',
    ].join('\n'),
    {
      mode: z.enum(['auto', 'manual']).optional().default('manual'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { instanceId } = args as { mode: 'auto' | 'manual'; instanceId?: string };
      return runWithInstance(instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const result = await evaluateInMain(instanceId, installTrayStubInMain, undefined as unknown as void);
          return jsonResult({ stub: 'tray', ...result });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  server.tool(
    'tray_click',
    [
      'Synthesise a tray event by invoking matching listeners.',
      'Requires electron_stub_tray installed first.',
    ].join('\n'),
    {
      trayId: z.number().int().optional()
        .describe('Tray instance id (defaults to most recently created).'),
      type: z.enum(['click', 'right-click', 'double-click']).optional().default('click'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { trayId, type, instanceId } = args as {
        trayId?: number;
        type: 'click' | 'right-click' | 'double-click';
        instanceId?: string;
      };
      return runWithInstance(instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const result = await evaluateInMain(instanceId, clickTrayInMain, {
            trayId: trayId ?? 0,
            type,
          });
          return jsonResult(result);
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  // -------------------------------------------------------------------------
  // T3.3 — Notification
  // -------------------------------------------------------------------------
  server.tool(
    'electron_stub_notification',
    [
      'Install a stub for the Notification constructor. Captures every',
      '{ title, body, silent, icon, actions, ... } per-instance into a registry.',
      'Native display becomes a no-op so tests do not leak notifications into',
      'the user\'s notification center.',
    ].join('\n'),
    {
      mode: z.enum(['auto', 'manual']).optional().default('manual'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { instanceId } = args as { mode: 'auto' | 'manual'; instanceId?: string };
      return runWithInstance(instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const result = await evaluateInMain(instanceId, installNotificationStubInMain, undefined as unknown as void);
          return jsonResult({ stub: 'notification', ...result });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  server.tool(
    'notification_assert',
    [
      'Assert the registry contains a notification matching the given criteria.',
      'title/body match by substring. instanceId matches a specific captured id.',
      'Returns matchCount + matched records. Requires electron_stub_notification.',
    ].join('\n'),
    {
      title: z.string().optional(),
      body: z.string().optional(),
      notificationInstanceId: z.number().int().optional()
        .describe('Captured notification id (NOT the MCP instanceId).'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { title, body, notificationInstanceId, instanceId } = args as {
        title?: string;
        body?: string;
        notificationInstanceId?: number;
        instanceId?: string;
      };
      return runWithInstance(instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const result = await evaluateInMain(instanceId, assertNotificationInMain, {
            title,
            body,
            instanceId: notificationInstanceId,
          });
          return jsonResult(result);
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  // -------------------------------------------------------------------------
  // T3.4 — shell.openExternal
  //
  // The user-facing `electron_shell_open_external` tool is owned by T2.2's
  // sugar agent (src/tools/sugar.ts). This module provides only the
  // auto-mode boot installer that T3.5 will call at launch.
  //
  // To keep the surface symmetrical with the other stubs, we register a
  // lightweight `electron_stub_shell_open_external` tool that explicitly
  // installs the auto-mode interceptor (sharing T2.2's registry symbol).
  // This is distinct from the sugar tool which is a one-shot per-call API.
  // -------------------------------------------------------------------------
  server.tool(
    'electron_stub_shell_open_external',
    [
      'Install the auto-mode interceptor for shell.openExternal.',
      'Reuses the same globalThis.__electromcp_shell_external__ registry as',
      'the T2.2 sugar tool, so subsequent electron_shell_open_external calls',
      'or in-app shell.openExternal invocations all flow through the same',
      'capture array. Idempotent.',
      '',
      'mode="capture" suppresses the OS handler and records URLs.',
      'mode="pass-through" records but still opens the URL via the original.',
    ].join('\n'),
    {
      stub: z.enum(['capture', 'pass-through']).optional().default('capture'),
      action: z.enum(['install', 'get']).optional().default('install'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { action, stub, instanceId } = args as {
        action: 'install' | 'get';
        stub: 'capture' | 'pass-through';
        instanceId?: string;
      };
      return runWithInstance(instanceId, { autoWindowSwitch: false }, async () => {
        try {
          if (action === 'get') {
            const result = await evaluateInMain(instanceId, getShellCallsInMain, undefined as unknown as void);
            return jsonResult(result);
          }
          const result = await evaluateInMain(instanceId, installShellStubInMain, { mode: stub });
          return jsonResult({ stub: 'shell.openExternal', ...result });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );
}

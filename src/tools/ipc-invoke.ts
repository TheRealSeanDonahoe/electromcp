// T1.10 — IPC invoke tools.
//
// Provides two MCP tools that match the `electron-playwright-helpers` API:
//
//   electron_ipc_invoke_main      — call a registered ipcMain.handle handler
//                                   from the MCP layer and capture the return.
//                                   Equivalent to ipcMainInvokeHandler().
//
//   electron_ipc_invoke_renderer  — drive ipcRenderer.invoke(channel, ...args)
//                                   from the renderer page and return the
//                                   resolved value to the MCP layer.
//                                   Equivalent to ipcRendererInvoke().
//
// Both tools serialize args/return through the structured-clone boundary, so
// only JSON-safe payloads are supported (matches Electron's own contract for
// IPC messages).
//
// ipcMain handler registration tracking
// -------------------------------------
// On the first invoke-main call against a given instance we install a
// substrate spy on `ipcMain.handle` so subsequent registrations are tracked
// in a global registry. This lets us:
//   (a) detect "channel not registered" early with a helpful error, and
//   (b) lay groundwork for T4.1/T4.2 (ipc_listen / ipc_traffic) which surface
//       registered handlers to agents.
//
// Implementation note: the substrate's installSpy() lives in src/mock/* —
// loading the compiled build/mock/* into the Electron main process is blocked
// by Electron 29 / Node 20's lack of `require(esm)` support (see comment in
// tests/mock/electron-smoke.test.js). Instead we inline a substrate-equivalent
// Strategy A install (direct property mutation) inside the evaluate() body.
// The semantics match installSpy: capture original, wrap with a router, store
// call args, restore on uninstall.

import { z } from 'zod';
import { getConnection } from '../connection.js';
import { jsonResult, errorResult } from './_format.js';
import { resolveInstanceId, runWithInstance, INSTANCE_ID_DESCRIPTION } from './_middleware.js';
import { ClassifiedError } from '../errors.js';
import type { Telemetry } from '../telemetry.js';
import type { ToolResult } from '../types.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

export function registerIpcInvokeTools(server: Server, _telemetry: Telemetry): void {
  // -------------------------------------------------------------------------
  // electron_ipc_invoke_main
  // -------------------------------------------------------------------------
  server.tool(
    'electron_ipc_invoke_main',
    [
      'Invoke a registered ipcMain.handle handler from the MCP layer (T1.10).',
      'Mirrors electron-playwright-helpers ipcMainInvokeHandler(app, channel, ...args).',
      'Looks up the handler in ipcMain (via Electron internal handler map) and calls it.',
      'Returns the resolved value or throws if the channel is not registered.',
      'Args must be JSON-serializable.',
    ].join('\n'),
    {
      channel: z.string(),
      args: z.array(z.unknown()).optional().default([]),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (raw): Promise<ToolResult> => {
      const { channel, args: ipcArgs, instanceId } = raw as {
        channel: string;
        args: unknown[];
        instanceId?: string;
      };
      return runWithInstance(instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const conn = getConnection(resolveInstanceId(instanceId));
          if (!conn.electronApp) {
            throw new ClassifiedError(
              'invalid_input',
              'electron_ipc_invoke_main requires launch mode (electronApp) — CDP attach cannot evaluate in main process',
            );
          }

          // Run inside main process. Track ipcMain.handle registrations on
          // first use so we can detect missing handlers cleanly.
          const result = await conn.electronApp.evaluate(
            async ({ ipcMain }, payload: { channel: string; args: unknown[] }) => {
              // ---- one-time install: track future ipcMain.handle calls ----
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const g = globalThis as any;
              if (!g.__electromcp_ipcHandle_tracked__) {
                g.__electromcp_ipcHandle_tracked__ = true;
                g.__electromcp_handle_registrations__ ??= [];
                const origHandle = ipcMain.handle.bind(ipcMain);
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                (ipcMain as any).handle = function (ch: string, listener: (...a: unknown[]) => unknown) {
                  g.__electromcp_handle_registrations__.push({
                    channel: ch,
                    registeredAt: Date.now(),
                  });
                  return origHandle(ch, listener);
                };
              }

              // ---- look up the handler ----
              // Electron stores handlers on a private `_invokeHandlers` Map.
              // Fallback: walk the registrations registry we populated above.
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const invokeHandlers: Map<string, (...a: unknown[]) => unknown> | undefined =
                (ipcMain as any)._invokeHandlers;
              const handler = invokeHandlers?.get(payload.channel);
              if (typeof handler !== 'function') {
                return {
                  ok: false,
                  reason: 'channel_not_registered',
                  channel: payload.channel,
                  registered: invokeHandlers ? Array.from(invokeHandlers.keys()) : [],
                };
              }

              // ---- synthesize an IpcMainInvokeEvent ----
              // Electron's signature: handler(event, ...args). The event object
              // for invoke-handlers exposes `sender`, `senderFrame`, `processId`,
              // `frameId`. We provide a minimal stub — most handlers don't read
              // event fields when invoked outside the renderer round-trip.
              const fakeEvent = {
                sender: null,
                senderFrame: null,
                processId: -1,
                frameId: -1,
                _electromcp_synthetic: true,
              };

              try {
                const value = await handler(fakeEvent, ...payload.args);
                return { ok: true, value };
              } catch (err) {
                return {
                  ok: false,
                  reason: 'handler_threw',
                  channel: payload.channel,
                  message: err instanceof Error ? err.message : String(err),
                };
              }
            },
            { channel, args: ipcArgs },
          );

          if (!result || typeof result !== 'object' || !('ok' in result)) {
            throw new ClassifiedError('evaluate_failed', 'electron_ipc_invoke_main: malformed result from main process');
          }
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const r = result as any;
          if (r.ok === false) {
            if (r.reason === 'channel_not_registered') {
              throw new ClassifiedError(
                'invalid_input',
                `ipcMain has no handler registered for channel ${JSON.stringify(channel)}. Registered channels: ${JSON.stringify(r.registered ?? [])}`,
              );
            }
            if (r.reason === 'handler_threw') {
              throw new ClassifiedError(
                'evaluate_failed',
                `ipcMain handler for ${JSON.stringify(channel)} threw: ${r.message}`,
              );
            }
            throw new ClassifiedError('evaluate_failed', `ipcMain invoke failed: ${JSON.stringify(r)}`);
          }
          return jsonResult({ channel, value: r.value });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  // -------------------------------------------------------------------------
  // electron_ipc_invoke_renderer
  // -------------------------------------------------------------------------
  server.tool(
    'electron_ipc_invoke_renderer',
    [
      'Drive ipcRenderer.invoke(channel, ...args) from the renderer page (T1.10).',
      'Mirrors electron-playwright-helpers ipcRendererInvoke(page, channel, ...args).',
      'Returns the resolved value from the matching ipcMain.handle handler.',
      'Args must be JSON-serializable.',
      'Requires ipcRenderer to be exposed via contextBridge as window.electron.ipcRenderer,',
      'or nodeIntegration enabled so renderer can require("electron").',
    ].join('\n'),
    {
      channel: z.string(),
      args: z.array(z.unknown()).optional().default([]),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (raw): Promise<ToolResult> => {
      const { channel, args: ipcArgs, instanceId } = raw as {
        channel: string;
        args: unknown[];
        instanceId?: string;
      };
      return runWithInstance(instanceId, { autoWindowSwitch: true }, async () => {
        try {
          const conn = getConnection(resolveInstanceId(instanceId));
          const value = await conn.page.evaluate(
            async ([ch, ...a]: unknown[]) => {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const w = window as any;
              const ipc =
                w.electron?.ipcRenderer ??
                (typeof require !== 'undefined' ? require('electron')?.ipcRenderer : undefined);
              if (!ipc || typeof ipc.invoke !== 'function') {
                throw new Error(
                  'ipcRenderer.invoke not accessible — expose it via contextBridge (window.electron.ipcRenderer) or enable nodeIntegration',
                );
              }
              return await ipc.invoke(ch as string, ...(a as unknown[]));
            },
            [channel, ...ipcArgs],
          );
          return jsonResult({ channel, value });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );
}

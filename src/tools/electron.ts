import { z } from 'zod';
import { getConnection, isCrashDetected } from '../connection.js';
import { jsonResult, errorResult } from './_format.js';
import type { Telemetry } from '../telemetry.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

export function registerElectronTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'electron_ipc_send',
    'Send a message on an IPC channel. Uses ipcRenderer in the renderer process.',
    {
      channel: z.string(),
      args: z.array(z.unknown()).optional().default([]),
    },
    async (args) => {
      const { channel, args: ipcArgs } = args as { channel: string; args: unknown[] };
      try {
        const conn = getConnection();
        // Always send from renderer context — ipcRenderer is a renderer-process module.
        // electronApp.evaluate() runs in the main process where ipcRenderer is undefined.
        await conn.page.evaluate(
          ([ch, ...a]: unknown[]) => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const ipc = (window as any).electron?.ipcRenderer
              ?? (typeof require !== 'undefined' ? (require as any)('electron')?.ipcRenderer : undefined);
            if (!ipc) throw new Error('ipcRenderer not accessible — expose it via contextBridge or enable nodeIntegration');
            ipc.send(ch, ...a);
          },
          [channel, ...ipcArgs],
        );
        return jsonResult({ sent: channel, args: ipcArgs });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'electron_stub_dialog',
    'Stub native OS file pickers and dialogs before triggering them — Playwright cannot interact with native OS dialogs.',
    {
      type: z.enum(['open', 'save', 'message', 'question']),
      returnValue: z.unknown(),
    },
    async (args) => {
      const { type, returnValue } = args as { type: 'open' | 'save' | 'message' | 'question'; returnValue: unknown };
      try {
        const conn = getConnection();
        if (conn.electronApp) {
          const methodMap: Record<string, string> = {
            open: 'showOpenDialog',
            save: 'showSaveDialog',
            message: 'showMessageBox',
            question: 'showMessageBox',
          };
          const method = methodMap[type];
          await conn.electronApp.evaluate(
            ({ dialog }, { m, rv }: { m: string; rv: unknown }) => {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              (dialog as any)[m] = () => Promise.resolve(rv);
            },
            { m: method, rv: returnValue },
          );
        } else {
          await conn.page.evaluate(
            ([t, rv]: unknown[]) => {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const d = (window as any).electron?.dialog;
              if (!d) throw new Error('window.electron.dialog is not exposed — this app may not expose dialog via contextBridge');
              const methodMap: Record<string, string> = {
                open: 'showOpenDialog',
                save: 'showSaveDialog',
                message: 'showMessageBox',
                question: 'showMessageBox',
              };
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              (d as any)[methodMap[t as string]] = () => Promise.resolve(rv);
            },
            [type, returnValue],
          );
        }
        return jsonResult({ stubbed: type, returnValue });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'electron_on_crash',
    'Wait until a renderer crash is detected or the timeout elapses.',
    {
      timeoutMs: z.number().optional().default(10000),
    },
    async (args) => {
      const { timeoutMs } = args as { timeoutMs: number };
      try {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          if (isCrashDetected()) return jsonResult({ crashed: true });
          await new Promise((r) => setTimeout(r, 100));
        }
        return jsonResult({ crashed: false, timedOut: true });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

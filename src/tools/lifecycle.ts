import { z } from 'zod';
import { getConnection, getConnectionLive, connect, disconnect, stopApp } from '../connection.js';
import { jsonResult, errorResult } from './_format.js';
import type { Telemetry } from '../telemetry.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

export function registerLifecycleTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'app_launch',
    'Launch an Electron app and connect to it via Playwright.',
    {
      executablePath: z.string(),
      args: z.array(z.string()).optional(),
      debugPort: z.number().optional(),
      harPath: z.string().optional(),
    },
    async (args) => {
      const { executablePath, args: appArgs, debugPort, harPath } = args as {
        executablePath: string;
        args?: string[];
        debugPort?: number;
        harPath?: string;
      };
      try {
        const conn = await connect({ mode: 'launch', executablePath, args: appArgs, port: debugPort, harPath });
        const pages = conn.electronApp ? await conn.electronApp.windows() : [conn.page];
        return jsonResult({ connected: true, mode: 'launch', windows: pages.length });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_connect',
    'Attach to a running Electron app via CDP.',
    {
      port: z.number().optional().default(9222),
      url: z.string().optional(),
    },
    async (args) => {
      const { port, url } = args as { port: number; url?: string };
      try {
        await connect({ mode: 'attach', port, url });
        return jsonResult({ connected: true, mode: 'attach', port });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_disconnect',
    'Disconnect from the current Electron app without stopping it.',
    {},
    async (_args) => {
      try {
        await disconnect();
        return jsonResult({ disconnected: true });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_stop',
    'Stop the Electron app and disconnect.',
    {
      timeoutMs: z.number().optional().default(5000),
    },
    async (args) => {
      const { timeoutMs } = args as { timeoutMs: number };
      try {
        await stopApp(timeoutMs);
        return jsonResult({ stopped: true });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_health',
    'Check connection health and current page state. Triggers reconnect if the page is dead.',
    {},
    async (_args) => {
      try {
        const conn = await getConnectionLive();
        const info = await conn.page.evaluate(() => ({
          title: document.title,
          url: location.href,
          readyState: document.readyState,
        }));
        return jsonResult({ ...info, connected: true, mode: conn.mode });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

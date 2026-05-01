import { z } from 'zod';
import {
  getConnection,
  getConnectionLive,
  getConsoleLogs,
  appendMainLog,
  isCrashDetected,
  resetCrash,
} from '../connection.js';
import { ClassifiedError, withRetry } from '../errors.js';
import { jsonResult, errorResult } from './_format.js';
import type { Telemetry } from '../telemetry.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

export function registerDebugTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'app_console_logs',
    'Retrieve console logs from renderer and/or main process.',
    {
      processType: z.enum(['renderer', 'main', 'all']).optional().default('all'),
      limit: z.number().optional().default(100),
    },
    async (args) => {
      const { processType, limit } = args as { processType: 'renderer' | 'main' | 'all'; limit: number };
      try {
        const logs = getConsoleLogs(processType === 'all' ? undefined : processType, limit);
        return jsonResult({ logs, count: logs.length });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_evaluate_renderer',
    'Runs JS in renderer process. Electron 27+ V8 GC errors are retried automatically.',
    {
      script: z.string(),
    },
    async (args) => {
      const { script } = args as { script: string };
      try {
        const conn = await getConnectionLive();
        const result = await withRetry(() => conn.page.evaluate(script));
        return jsonResult({ result });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_evaluate_main',
    'Runs JS in the Electron main process. Requires ALLOW_MAIN_EVAL=1 and launch mode (not CDP attach).',
    {
      script: z.string(),
    },
    async (args) => {
      const { script } = args as { script: string };
      try {
        if (process.env.ALLOW_MAIN_EVAL !== '1') {
          throw new ClassifiedError('permission_denied', 'Set ALLOW_MAIN_EVAL=1 to enable main process evaluation');
        }
        const conn = getConnection();
        if (!conn.electronApp) {
          throw new ClassifiedError('evaluate_failed', 'evaluate_main requires launch mode (not CDP attach)');
        }
        const result = await conn.electronApp.evaluate(script as Parameters<typeof conn.electronApp.evaluate>[0]);
        appendMainLog(String(result));
        return jsonResult({ result });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_crash_status',
    'Check if the renderer has crashed since last reset.',
    {},
    async (_args) => {
      try {
        return jsonResult({ crashed: isCrashDetected() });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_crash_reset',
    'Reset the crash flag so future crash_status checks start fresh.',
    {},
    async (_args) => {
      try {
        resetCrash();
        return jsonResult({ reset: true });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

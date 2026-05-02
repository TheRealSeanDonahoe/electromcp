import { z } from 'zod';
import {
  getConnection,
  getConnectionLive,
  getConsoleLogs,
  appendMainLog,
  isCrashDetected,
  resetCrash,
  getInstanceSettings,
} from '../connection.js';
import { ClassifiedError, withRetry } from '../errors.js';
import { jsonResult, errorResult } from './_format.js';
import { resolveInstanceId, runWithInstance, INSTANCE_ID_DESCRIPTION } from './_middleware.js';
import type { Telemetry } from '../telemetry.js';
import type { ToolResult } from '../types.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

/**
 * Main-eval gate. Returns true when EITHER the env var is set OR the resolved
 * per-instance preset/setting permits it. Pure (takes settings as a param) so
 * tests can pin both legs of the OR without spinning up an Electron process.
 *
 * Codex audit (2026-05-02): preset wiring was previously ignored — only env
 * var was honored, so `permissive` / `dev` presets silently failed.
 */
export function isMainEvalAllowed(settings: { allowMainEval?: boolean }): boolean {
  if (process.env.ALLOW_MAIN_EVAL === '1') return true;
  return settings.allowMainEval === true;
}

export function registerDebugTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'app_console_logs',
    'Retrieve console logs from renderer and/or main process.',
    {
      processType: z.enum(['renderer', 'main', 'all']).optional().default('all'),
      limit: z.number().optional().default(100),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { processType, limit, instanceId } = args as {
        processType: 'renderer' | 'main' | 'all';
        limit: number;
        instanceId?: string;
      };
      try {
        const id = resolveInstanceId(instanceId);
        const logs = getConsoleLogs(processType === 'all' ? undefined : processType, limit, id);
        return jsonResult({ logs, count: logs.length, instanceId: id });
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
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { script, instanceId } = args as { script: string; instanceId?: string };
      return runWithInstance(instanceId, { autoWindowSwitch: true }, async () => {
        try {
          const conn = await getConnectionLive(resolveInstanceId(instanceId));
          const result = await withRetry(() => conn.page.evaluate(script));
          return jsonResult({ result });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  server.tool(
    'app_evaluate_main',
    'Runs JS in the Electron main process. Requires either ALLOW_MAIN_EVAL=1 in the environment OR a preset that grants allowMainEval (`permissive`, `dev`, or an explicit `settings.allowMainEval: true` on launch). Launch mode only — CDP attach cannot eval into the main process.',
    {
      script: z.string(),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { script, instanceId } = args as { script: string; instanceId?: string };
      try {
        const id = resolveInstanceId(instanceId);
        if (!isMainEvalAllowed(getInstanceSettings(id))) {
          throw new ClassifiedError(
            'permission_denied',
            'Main process evaluation is gated. Either set ALLOW_MAIN_EVAL=1, or launch with preset: "permissive" | "dev", or pass settings: { allowMainEval: true }.',
          );
        }
        const conn = getConnection(id);
        if (!conn.electronApp) {
          throw new ClassifiedError('evaluate_failed', 'evaluate_main requires launch mode (not CDP attach)');
        }
        const result = await conn.electronApp.evaluate(script as Parameters<typeof conn.electronApp.evaluate>[0]);
        appendMainLog(String(result), id);
        return jsonResult({ result });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_crash_status',
    'Check if the renderer has crashed since last reset.',
    {
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { instanceId } = args as { instanceId?: string };
      try {
        return jsonResult({ crashed: isCrashDetected(resolveInstanceId(instanceId)) });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_crash_reset',
    'Reset the crash flag so future crash_status checks start fresh.',
    {
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { instanceId } = args as { instanceId?: string };
      try {
        resetCrash(resolveInstanceId(instanceId));
        return jsonResult({ reset: true });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

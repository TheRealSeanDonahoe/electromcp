/**
 * T2.5 — `electron_main_state` tool registration.
 *
 * THE marquee read tool. Single call returns a structured snapshot of the
 * Electron app's nervous system: app info, windows, IPC handlers, menu tree,
 * trays, recent app events. See `src/main-state/collector.ts` for shape +
 * implementation details.
 *
 * Curated read — does NOT require ALLOW_MAIN_EVAL.
 */
import { z } from 'zod';
import { jsonResult, errorResult } from './_format.js';
import { resolveInstanceId, INSTANCE_ID_DESCRIPTION } from './_middleware.js';
import { collectMainState } from '../main-state/collector.js';
import type { Telemetry } from '../telemetry.js';
import type { ToolResult } from '../types.js';

type Server = {
  tool: (
    name: string,
    description: string,
    schema: unknown,
    handler: (args: unknown) => Promise<unknown>,
  ) => void;
};

export function registerMainStateTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'electron_main_state',
    [
      'Capture a structured snapshot of the Electron app\'s main-process state.',
      'Returns one object: { app, windows, ipcHandlers, menu, trays, recentEvents, collectedAt, instanceId }.',
      '',
      '  - app:           { isReady, isPackaged, version, name, locale, theme }',
      '  - windows[]:     { id, title, url, visible, focused, minimized, maximized, fullscreen, bounds }',
      '  - ipcHandlers[]: registered ipcMain.handle / ipcMain.on channel names',
      '  - menu:          MenuTree | null (Menu.getApplicationMenu walked recursively)',
      '  - trays[]:       { id, title, toolTip } — Tray instances tracked since first call',
      '  - recentEvents[]:{ name, ts, args? } — last 50 app-level events',
      '',
      'Curated read — does NOT require ALLOW_MAIN_EVAL.',
      'Lazy bootstrap: on first call, installs a Tray constructor spy and app-event ring buffer.',
      'Requires launch mode (app_launch). CDP-attach connections are rejected.',
    ].join('\n'),
    {
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (rawArgs): Promise<ToolResult> => {
      const { instanceId } = rawArgs as { instanceId?: string };
      try {
        const snapshot = await collectMainState(resolveInstanceId(instanceId));
        return jsonResult(snapshot);
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

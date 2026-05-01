import { z } from 'zod';
import { getConnectionLive, switchWindow, listWindows } from '../connection.js';
import { ClassifiedError } from '../errors.js';
import { jsonResult, errorResult } from './_format.js';
import { resolveInstanceId, INSTANCE_ID_DESCRIPTION } from './_middleware.js';
import type { Telemetry } from '../telemetry.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

// Note: window_list / window_switch / window_get_by_title intentionally do NOT
// run the auto-window-switch middleware — they are the mechanism that picks
// the active window. Auto-switch before these tools would race their own work.

export function registerWindowTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'window_list',
    'List all open windows with index, title, and URL.',
    {
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args) => {
      const { instanceId } = args as { instanceId?: string };
      try {
        const id = resolveInstanceId(instanceId);
        await getConnectionLive(id);
        const windows = await listWindows(id);
        return jsonResult({ windows, instanceId: id });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'window_switch',
    'Switch focus to a window by index (number) or title/URL substring (string).',
    {
      target: z.union([z.string(), z.number()]),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args) => {
      const { target, instanceId } = args as { target: string | number; instanceId?: string };
      try {
        const id = resolveInstanceId(instanceId);
        const page = await switchWindow(target, id);
        const [title, url] = await Promise.all([page.title(), Promise.resolve(page.url())]);
        return jsonResult({ switched: true, title, url, instanceId: id });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'window_get_by_title',
    'Find the first window whose title contains the given string (case-insensitive).',
    {
      title: z.string(),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args) => {
      const { title, instanceId } = args as { title: string; instanceId?: string };
      try {
        const id = resolveInstanceId(instanceId);
        await getConnectionLive(id);
        const windows = await listWindows(id);
        const match = windows.find((w) => w.title.toLowerCase().includes(title.toLowerCase()));
        if (!match) {
          throw new ClassifiedError('element_not_found', `No window with title containing "${title}"`);
        }
        return jsonResult({ found: true, index: match.index, title: match.title, url: match.url, instanceId: id });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

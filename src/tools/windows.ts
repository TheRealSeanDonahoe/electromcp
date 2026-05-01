import { z } from 'zod';
import { getConnectionLive, switchWindow, listWindows } from '../connection.js';
import { ClassifiedError } from '../errors.js';
import { jsonResult, errorResult } from './_format.js';
import type { Telemetry } from '../telemetry.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

export function registerWindowTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'window_list',
    'List all open windows with index, title, and URL.',
    {},
    async (_args) => {
      try {
        await getConnectionLive();
        const windows = await listWindows();
        return jsonResult({ windows });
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
    },
    async (args) => {
      const { target } = args as { target: string | number };
      try {
        const page = await switchWindow(target);
        const [title, url] = await Promise.all([page.title(), Promise.resolve(page.url())]);
        return jsonResult({ switched: true, title, url });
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
    },
    async (args) => {
      const { title } = args as { title: string };
      try {
        await getConnectionLive();
        const windows = await listWindows();
        const match = windows.find((w) => w.title.toLowerCase().includes(title.toLowerCase()));
        if (!match) {
          throw new ClassifiedError('element_not_found', `No window with title containing "${title}"`);
        }
        return jsonResult({ found: true, index: match.index, title: match.title, url: match.url });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

import { z } from 'zod';
import { getConnectionLive } from '../connection.js';
import { jsonResult, errorResult, imageResult } from './_format.js';
import { resolveInstanceId, runWithInstance, INSTANCE_ID_DESCRIPTION } from './_middleware.js';
import type { Telemetry } from '../telemetry.js';
import type { ToolResult } from '../types.js';
import { screenshotMatch } from '../visual/match.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

async function getPage(windowIndex: number | undefined, instanceId: string) {
  const conn = await getConnectionLive(instanceId);
  if (windowIndex !== undefined && conn.electronApp) {
    const windows = await conn.electronApp.windows();
    return windows[windowIndex] ?? conn.page;
  }
  return conn.page;
}

export function registerVisualTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'ui_screenshot',
    'Take a screenshot of the current window.',
    {
      windowIndex: z.number().optional(),
      fullPage: z.boolean().optional().default(false),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { windowIndex, fullPage, instanceId } = args as { windowIndex?: number; fullPage: boolean; instanceId?: string };
      return runWithInstance(instanceId, { autoWindowSwitch: true }, async () => {
        try {
          const page = await getPage(windowIndex, resolveInstanceId(instanceId));
          const buffer = await page.screenshot({ fullPage, type: 'png' });
          return imageResult(buffer.toString('base64'));
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  server.tool(
    'ui_accessibility_snapshot',
    'Cheaper than screenshot — use this first to understand page structure. Returns the accessibility tree.',
    {
      windowIndex: z.number().optional(),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { windowIndex, instanceId } = args as { windowIndex?: number; instanceId?: string };
      return runWithInstance(instanceId, { autoWindowSwitch: true }, async () => {
        try {
          const page = await getPage(windowIndex, resolveInstanceId(instanceId));
          const snapshot = await page.ariaSnapshot();
          return jsonResult({ snapshot });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  server.tool(
    'ui_get_dom',
    'Get HTML content of the page or a specific element.',
    {
      selector: z.string().optional(),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { selector, instanceId } = args as { selector?: string; instanceId?: string };
      return runWithInstance(instanceId, { autoWindowSwitch: true }, async () => {
        try {
          const conn = await getConnectionLive(resolveInstanceId(instanceId));
          const html = selector
            ? await conn.page.locator(selector).innerHTML()
            : await conn.page.content();
          return jsonResult({ html });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  server.tool(
    'ui_screenshot_match',
    'Visual regression match. Take a screenshot, diff against a stored per-OS baseline, return pass/fail + diff %. First call creates the baseline. Auto-masks the OS titlebar/traffic-light region.',
    {
      name: z.string().describe('Logical name for the baseline. Stored as .electromcp/baselines/<platform>/<name>.png'),
      mask: z
        .array(
          z.object({
            x: z.number(),
            y: z.number(),
            width: z.number(),
            height: z.number(),
          }),
        )
        .optional()
        .describe('Extra mask regions, merged with the auto per-OS mask.'),
      tolerance: z
        .number()
        .min(0)
        .max(1)
        .optional()
        .describe('Pixelmatch threshold 0..1 (default 0.1).'),
      maxDiffPercent: z
        .number()
        .min(0)
        .max(1)
        .optional()
        .describe('Max diff fraction (0..1) before result=fail. Default 0.01.'),
      windowIndex: z.number().optional(),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const {
        name,
        mask,
        tolerance,
        maxDiffPercent,
        windowIndex,
        instanceId,
      } = args as {
        name: string;
        mask?: { x: number; y: number; width: number; height: number }[];
        tolerance?: number;
        maxDiffPercent?: number;
        windowIndex?: number;
        instanceId?: string;
      };
      return runWithInstance(instanceId, { autoWindowSwitch: true }, async () => {
        try {
          const page = await getPage(windowIndex, resolveInstanceId(instanceId));
          const result = await screenshotMatch(page, {
            name,
            mask,
            tolerance,
            maxDiffPercent,
          });
          return jsonResult(result, result.result === 'fail' || result.result === 'size-mismatch');
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  server.tool(
    'ui_observe',
    'Use when visual inspection is needed — returns screenshot for AI analysis.',
    {
      question: z.string(),
      windowIndex: z.number().optional(),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { question, windowIndex, instanceId } = args as { question: string; windowIndex?: number; instanceId?: string };
      return runWithInstance(instanceId, { autoWindowSwitch: true }, async () => {
        try {
          const page = await getPage(windowIndex, resolveInstanceId(instanceId));
          const buffer = await page.screenshot({ type: 'png' });
          const base64 = buffer.toString('base64');
          return {
            content: [
              { type: 'image' as const, data: base64, mimeType: 'image/png' },
              { type: 'text' as const, text: `Observe: ${question}` },
            ],
          };
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );
}

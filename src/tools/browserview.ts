/**
 * M7 — BrowserView MCP tools.
 *
 * Wraps src/browserview/cdp.ts in three MCP tools:
 *   - browserview_list       → enumerate BrowserView targets in this instance
 *   - browserview_evaluate   → run JS inside a BrowserView's renderer
 *   - browserview_screenshot → PNG of a BrowserView's current frame
 *
 * All three accept an optional `instanceId` (multi-instance support per
 * src/tools/_middleware.ts). They REQUIRE `playwright-launch` mode because
 * the underlying shim reads `process.debugPort` from the Electron main
 * process — that's only meaningful when we own the launch (cdp-attach mode
 * already speaks CDP through Playwright and would surface BrowserViews via
 * its own page list).
 */
import { z } from 'zod';
import { getConnectionLive } from '../connection.js';
import { runWithInstance, resolveInstanceId } from './_middleware.js';
import { jsonResult, imageResult, errorResult } from './_format.js';
import { ClassifiedError } from '../errors.js';
import {
  listBrowserViews,
  evaluateInBrowserView,
  screenshotBrowserView,
} from '../browserview/cdp.js';
import type { Telemetry } from '../telemetry.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

export function registerBrowserViewTools(server: Server, _telemetry: Telemetry): void {
  // -----------------------------------------------------------------------
  // browserview_list
  // -----------------------------------------------------------------------
  server.tool(
    'browserview_list',
    'List BrowserView targets attached to this Electron process. Works around electron#39507 (Playwright _electron does not surface BrowserViews). Returns CDP target ids you can pass to browserview_evaluate / browserview_screenshot.',
    {
      instanceId: z.string().optional(),
    },
    async (rawArgs) => {
      const args = (rawArgs ?? {}) as { instanceId?: string };
      return runWithInstance(args.instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const conn = await getConnectionLive(resolveInstanceId(args.instanceId));
          if (conn.mode !== 'playwright-launch' || !conn.electronApp) {
            throw new ClassifiedError(
              'invalid_input',
              'browserview_list requires playwright-launch mode (cdp-attach already exposes pages directly).',
            );
          }
          const targets = await listBrowserViews(conn.electronApp);
          return jsonResult({ targets });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  // -----------------------------------------------------------------------
  // browserview_evaluate
  // -----------------------------------------------------------------------
  server.tool(
    'browserview_evaluate',
    'Evaluate a JS expression inside a BrowserView renderer (by CDP target id from browserview_list). Result is returned by value (deep-cloneable only).',
    {
      id: z.string().min(1),
      script: z.string().min(1),
      instanceId: z.string().optional(),
    },
    async (rawArgs) => {
      const args = (rawArgs ?? {}) as { id: string; script: string; instanceId?: string };
      return runWithInstance(args.instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const conn = await getConnectionLive(resolveInstanceId(args.instanceId));
          if (conn.mode !== 'playwright-launch' || !conn.electronApp) {
            throw new ClassifiedError(
              'invalid_input',
              'browserview_evaluate requires playwright-launch mode.',
            );
          }
          const result = await evaluateInBrowserView(conn.electronApp, args.id, args.script);
          return jsonResult({ result });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  // -----------------------------------------------------------------------
  // browserview_screenshot
  // -----------------------------------------------------------------------
  server.tool(
    'browserview_screenshot',
    'Capture a PNG screenshot of a BrowserView (by CDP target id from browserview_list). Returns base64-encoded PNG image content.',
    {
      id: z.string().min(1),
      instanceId: z.string().optional(),
    },
    async (rawArgs) => {
      const args = (rawArgs ?? {}) as { id: string; instanceId?: string };
      return runWithInstance(args.instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const conn = await getConnectionLive(resolveInstanceId(args.instanceId));
          if (conn.mode !== 'playwright-launch' || !conn.electronApp) {
            throw new ClassifiedError(
              'invalid_input',
              'browserview_screenshot requires playwright-launch mode.',
            );
          }
          const pngBase64 = await screenshotBrowserView(conn.electronApp, args.id);
          return imageResult(pngBase64, 'image/png');
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );
}

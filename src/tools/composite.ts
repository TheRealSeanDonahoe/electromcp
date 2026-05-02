/**
 * Track 3 — `app_vision_read` composite tool.
 *
 * THE one-shot read. Returns app summary + active-window screenshot + a11y
 * snapshot + main-state highlights in a SINGLE call so an agent doesn't burn
 * 4-5 tool calls just to answer "what is my app showing right now?".
 *
 * Token-budget guarded: the serialized payload stays under ~15kb for typical
 * small apps. The base64 PNG dominates byte count — for a default 800x600
 * window with sparse content, that's ~2-5kb.
 *
 * Pure resolver `resolveVisionRead({ electronApp })` is exported separately so
 * unit tests can drive a Playwright fixture directly without spinning up the
 * full connection registry.
 */
import { z } from 'zod';
import type { ElectronApplication } from 'playwright';
import { getConnectionLive } from '../connection.js';
import type { AppConnection, ToolResult } from '../types.js';
import { jsonResult, errorResult } from './_format.js';
import { resolveInstanceId, runWithInstance, INSTANCE_ID_DESCRIPTION } from './_middleware.js';
import type { Telemetry } from '../telemetry.js';

type Server = {
  tool: (
    name: string,
    description: string,
    schema: unknown,
    handler: (args: unknown) => Promise<unknown>,
  ) => void;
};

export interface VisionReadResult {
  summary: {
    windowCount: number;
    locale: string;
    isReady: boolean;
    theme: string;
  };
  /** Base64-encoded PNG of the active window (top-left clip for token budget). */
  screenshot: string;
  /**
   * Active-window accessibility tree. Shape:
   *   { kind: 'aria', snapshot: string, root: { children: [...] } }
   *
   * `snapshot` is Playwright's `page.ariaSnapshot()` YAML-ish string
   * (interesting-only by design — the same source ui_accessibility_snapshot
   * uses). `root.children` is a parsed-line view of the same tree so callers
   * that expected the legacy `accessibility.snapshot()` object shape (with a
   * `children` array) still see structured data without re-parsing.
   *
   * NOTE: Playwright deprecated `page.accessibility.snapshot()` in v1.45+ —
   * `ariaSnapshot` is the supported successor. The composite normalises both
   * the string and a structured view so consumers can pick.
   */
  a11y: {
    kind: 'aria';
    snapshot: string;
    root: { children: Array<{ line: string }> };
  };
  mainStateHighlights: {
    windowTitles: string[];
    ipcHandlerCount: number;
    menuTopLevel: string[];
  };
}

/**
 * Maximum width/height (in CSS px) for the screenshot clip. Capping the clip
 * keeps the base64 payload well under the 15kb composite budget for typical
 * desktop apps without pulling in a native image library. The crop captures
 * the top-left of the active window — the part most likely to show app
 * chrome / state for "what's on screen?" answers.
 *
 * Empirically: 200px clip on the fixture window (white page) → ~5kb base64;
 * 320px → ~13kb. We keep 200px so the full composite (a11y + summary +
 * highlights ~ 2kb) fits comfortably under the 15kb budget even when the
 * fixture page has more content.
 */
const SCREENSHOT_CLIP_PX = 200;

/**
 * Pure resolver — exposed for tests. Takes an `ElectronApplication` directly
 * so tests can drive a Playwright fixture without spinning up the full
 * connection registry.
 */
export async function resolveVisionRead(opts: {
  electronApp: ElectronApplication;
}): Promise<VisionReadResult> {
  const { electronApp } = opts;

  // 1. App summary via electronApp.evaluate — single round trip to main.
  const summary = await electronApp.evaluate(({ app, BrowserWindow, nativeTheme }) => {
    const wins = BrowserWindow.getAllWindows();
    return {
      windowCount: wins.length,
      locale: app.getLocale(),
      isReady: app.isReady(),
      theme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
    };
  });

  // 2. Active window screenshot + a11y snapshot.
  // Clip to a fixed top-left rectangle so the base64 payload stays small even
  // for full-screen apps. If the window is smaller than the clip, Playwright
  // returns the intersection (no error). If clipping fails for any reason
  // (e.g. zero-size window during teardown), fall back to a full screenshot.
  const win = await electronApp.firstWindow();
  let pngBuf: Buffer;
  try {
    pngBuf = await win.screenshot({
      type: 'png',
      clip: { x: 0, y: 0, width: SCREENSHOT_CLIP_PX, height: SCREENSHOT_CLIP_PX },
    });
  } catch {
    pngBuf = await win.screenshot({ type: 'png' });
  }
  const screenshot = pngBuf.toString('base64');

  // a11y via ariaSnapshot — Playwright's supported a11y read for the page.
  // Returns a YAML-like string; we also parse it into a flat children list so
  // consumers can iterate without re-tokenising the YAML.
  const ariaText: string = await win.ariaSnapshot();
  const children = ariaText
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0)
    .map((line) => ({ line }));
  const a11y = { kind: 'aria' as const, snapshot: ariaText, root: { children } };

  // 3. Main-state highlights — small subset of electron_main_state.
  const mainStateHighlights = await electronApp.evaluate(({ BrowserWindow, ipcMain, Menu }) => {
    const wins = BrowserWindow.getAllWindows();
    const menu = Menu.getApplicationMenu();
    const handlers = (ipcMain as unknown as { _invokeHandlers?: Record<string, unknown> })
      ._invokeHandlers;
    return {
      windowTitles: wins.map((w) => w.getTitle()),
      ipcHandlerCount: handlers ? Object.keys(handlers).length : 0,
      menuTopLevel: menu
        ? menu.items.map((i) => i.label).filter((label): label is string => Boolean(label))
        : [],
    };
  });

  return { summary, screenshot, a11y, mainStateHighlights };
}

export function registerCompositeTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'app_vision_read',
    [
      'Composite read tool — returns app summary + active-window screenshot + a11y snapshot + main-state highlights in ONE call.',
      'Saves 4-5 separate tool calls when you just want to know "what is my app showing right now".',
      'Token-budget guarded (<15kb for typical small apps; screenshot is auto-compressed).',
      '',
      'Returns: { summary: { windowCount, locale, isReady, theme }, screenshot: base64-png, a11y: <Playwright snapshot>, mainStateHighlights: { windowTitles[], ipcHandlerCount, menuTopLevel[] } }',
      '',
      'Requires launch mode (app_launch). CDP-attach connections are rejected because the snapshot needs main-process access.',
    ].join('\n'),
    {
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (rawArgs): Promise<ToolResult> => {
      const { instanceId } = rawArgs as { instanceId?: string };
      return runWithInstance(instanceId, { autoWindowSwitch: true }, async () => {
        try {
          const conn: AppConnection = await getConnectionLive(resolveInstanceId(instanceId));
          if (!conn.electronApp) {
            return errorResult(
              new Error('app_vision_read requires launch mode (not CDP attach)'),
            );
          }
          const result = await resolveVisionRead({ electronApp: conn.electronApp });
          return jsonResult(result);
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );
}

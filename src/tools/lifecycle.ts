import { z } from 'zod';
import {
  getConnectionLive,
  connect,
  disconnect,
  stopApp,
  getInstanceSettings,
  getInstancePreset,
} from '../connection.js';
import { jsonResult, errorResult } from './_format.js';
import { resolveInstanceId, INSTANCE_ID_DESCRIPTION } from './_middleware.js';
import type { Telemetry } from '../telemetry.js';
import type { PresetName, PresetSettings } from '../presets.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

export function registerLifecycleTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'app_launch',
    [
      'Launch an Electron app and connect to it via Playwright.',
      'Zero-config: omit executablePath to auto-resolve in this order:',
      '  1) appBinaryPath — explicit pre-built binary path',
      '  2) appEntryPoint — node_modules/.bin/electron + [entryPoint]',
      '  3) Electron Forge auto-detect (out/<name>-<platform>-<arch>/...)',
      '  4) electron-builder auto-detect (dist/{mac,mac-arm64,win-unpacked,linux-unpacked}/...)',
      '  5) Raw dev fallback — node_modules/.bin/electron + [package.json#main]',
      '',
      'Multi-instance: pass instanceId to launch a second/third app in parallel.',
      'Each instanceId tracks its own connection, console logs, and active window.',
    ].join('\n'),
    {
      executablePath: z.string().optional(),
      appBinaryPath: z.string().optional(),
      appEntryPoint: z.string().optional(),
      cwd: z.string().optional(),
      args: z.array(z.string()).optional(),
      debugPort: z.number().int().min(0).max(65535).optional()
        .describe('Chromium remote-debugging port. 0 = pick a free port (recommended for local dev). Range [0,65535]. Setting this implicitly enables --remote-debugging-port.'),
      enableRemoteDebugging: z.boolean().optional()
        .describe('Append --remote-debugging-port=0 to Electron args. Default: false. Required for browserview_* tools. Plain Playwright does not add this flag; enabling it has been linked to blank-renderer races on some apps.'),
      harPath: z.string().optional(),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
      // T1.9 — config presets
      preset: z
        .enum(['strict', 'balanced', 'permissive', 'dev'])
        .optional()
        .describe(
          'Settings bundle. strict=production-CI (no stubs, audit on, no main eval). '
          + 'balanced=test defaults (auto stubs, audit on). '
          + 'permissive=trusted-dev (auto stubs, audit off, main eval on, vision fallback on). '
          + 'dev=permissive + verbose. Default: balanced.',
        ),
      stubMode: z.enum(['auto', 'off', 'on']).optional()
        .describe('Override the preset stubMode setting.'),
      auditLog: z.boolean().optional()
        .describe('Override the preset auditLog setting.'),
      allowMainEval: z.boolean().optional()
        .describe('Override the preset allowMainEval setting.'),
      verbose: z.boolean().optional()
        .describe('Override the preset verbose setting.'),
      visionFallback: z.boolean().optional()
        .describe('Override the preset visionFallback setting.'),
    },
    async (args) => {
      const {
        executablePath,
        appBinaryPath,
        appEntryPoint,
        cwd,
        args: appArgs,
        debugPort,
        enableRemoteDebugging,
        harPath,
        instanceId,
        preset,
        stubMode,
        auditLog,
        allowMainEval,
        verbose,
        visionFallback,
      } = args as {
        executablePath?: string;
        appBinaryPath?: string;
        appEntryPoint?: string;
        cwd?: string;
        args?: string[];
        debugPort?: number;
        enableRemoteDebugging?: boolean;
        harPath?: string;
        instanceId?: string;
        preset?: PresetName;
        stubMode?: PresetSettings['stubMode'];
        auditLog?: boolean;
        allowMainEval?: boolean;
        verbose?: boolean;
        visionFallback?: boolean;
      };
      try {
        const id = resolveInstanceId(instanceId);
        // Build the explicit-overrides bag — only include keys the caller passed.
        const overrides: Partial<PresetSettings> = {};
        if (stubMode !== undefined) overrides.stubMode = stubMode;
        if (auditLog !== undefined) overrides.auditLog = auditLog;
        if (allowMainEval !== undefined) overrides.allowMainEval = allowMainEval;
        if (verbose !== undefined) overrides.verbose = verbose;
        if (visionFallback !== undefined) overrides.visionFallback = visionFallback;

        const conn = await connect({
          mode: 'launch',
          executablePath,
          appBinaryPath,
          appEntryPoint,
          cwd,
          args: appArgs,
          port: debugPort,
          enableRemoteDebugging,
          harPath,
          preset,
          settings: Object.keys(overrides).length > 0 ? overrides : undefined,
        }, id);
        const pages = conn.electronApp ? await conn.electronApp.windows() : [conn.page];
        return jsonResult({
          connected: true,
          mode: 'launch',
          windows: pages.length,
          instanceId: id,
          preset: getInstancePreset(id),
          settings: getInstanceSettings(id),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_connect',
    'Attach to a running Electron app via CDP.',
    {
      port: z.number().int().min(1).max(65535).optional().default(9222)
        .describe('CDP port the running Electron app is listening on. Range [1,65535].'),
      url: z.string().optional(),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args) => {
      const { port, url, instanceId } = args as { port: number; url?: string; instanceId?: string };
      try {
        const id = resolveInstanceId(instanceId);
        await connect({ mode: 'attach', port, url }, id);
        return jsonResult({ connected: true, mode: 'attach', port, instanceId: id });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_disconnect',
    'Disconnect from the current Electron app without stopping it.',
    {
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args) => {
      const { instanceId } = args as { instanceId?: string };
      try {
        const id = resolveInstanceId(instanceId);
        await disconnect(id);
        return jsonResult({ disconnected: true, instanceId: id });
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
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args) => {
      const { timeoutMs, instanceId } = args as { timeoutMs: number; instanceId?: string };
      try {
        const id = resolveInstanceId(instanceId);
        await stopApp(timeoutMs, id);
        return jsonResult({ stopped: true, instanceId: id });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_health',
    'Check connection health and current page state. Triggers reconnect if the page is dead.',
    {
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args) => {
      const { instanceId } = args as { instanceId?: string };
      try {
        const id = resolveInstanceId(instanceId);
        const conn = await getConnectionLive(id);
        const info = await conn.page.evaluate(() => ({
          title: document.title,
          url: location.href,
          readyState: document.readyState,
        }));
        return jsonResult({ ...info, connected: true, mode: conn.mode, instanceId: id });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

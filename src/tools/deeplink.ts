/**
 * MCP tool registrations for the deep-link harness (T5.5 + T5.6 + T5.7).
 *
 * Tools registered:
 *   - app_deeplink_register             — T5.5
 *   - app_deeplink_fire                 — T5.6
 *   - app_deeplink_simulate_cold_start  — T5.7
 *   - app_deeplink_assert               — T5.8 (W5 placeholder)
 *
 * The placeholder `app_deeplink_assert` returns a structured "not yet
 * implemented" payload so callers don't get a spec-mismatch surprise. W5
 * (builder-harness) will wire it into the live `app.on('open-url'/'second-
 * instance')` listener registry once that observability hook lands.
 */

import { z } from 'zod';
import { jsonResult, errorResult } from './_format.js';
import {
  registerDeeplinkScheme,
  unregisterDeeplinkScheme,
  fireDeeplink,
  simulateColdStart,
  assertDeeplink,
} from '../harness/deeplink.js';
import type { Telemetry } from '../telemetry.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

export function registerDeeplinkTools(server: Server, _telemetry: Telemetry): void {
  // ---------------------------------------------------------------------------
  // T5.5 — register
  // ---------------------------------------------------------------------------
  server.tool(
    'app_deeplink_register',
    [
      'Register a custom URL scheme so the OS routes <scheme>:// links to the connected dev binary.',
      'Works around app.setAsDefaultProtocolClient dev-mode brokenness on macOS/Linux.',
      'Strategies: macOS → lsregister + setAsDefaultProtocolClient. Windows → HKCU\\Software\\Classes\\<scheme>. Linux → ~/.local/share/applications/*.desktop + xdg-mime.',
      'Pass `dev: true` (default) to use throwaway dev-binary registration. Always pair with app_deeplink_unregister in tests.',
    ].join('\n'),
    {
      scheme: z.string().min(1),
      dev: z.boolean().optional().default(true),
      appBinaryPath: z.string().optional(),
      instanceId: z.string().optional(),
    },
    async (args) => {
      const { scheme, dev, appBinaryPath, instanceId } = args as {
        scheme: string;
        dev?: boolean;
        appBinaryPath?: string;
        instanceId?: string;
      };
      try {
        const result = await registerDeeplinkScheme({ scheme, dev, appBinaryPath, instanceId });
        return jsonResult(result);
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  // Sibling cleanup primitive (not in the plan task list, but you can't have
  // register-without-unregister in tests without leaking state).
  server.tool(
    'app_deeplink_unregister',
    'Remove anything app_deeplink_register wrote (registry key / .desktop file). No-op on macOS — see deeplink.ts notes.',
    {
      scheme: z.string().min(1),
    },
    async (args) => {
      const { scheme } = args as { scheme: string };
      try {
        await unregisterDeeplinkScheme(scheme);
        return jsonResult({ unregistered: scheme });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  // ---------------------------------------------------------------------------
  // T5.6 — fire (warm start)
  // ---------------------------------------------------------------------------
  server.tool(
    'app_deeplink_fire',
    [
      'Fire a deep-link directly into the running main process — bypasses the OS entirely.',
      'macOS: synthesizes app.emit("open-url", evt, url).',
      'Win/Linux: synthesizes app.emit("second-instance", evt, [execPath, url], cwd, {}).',
      'Pass `event` to override platform default. Requires launch-mode connection (electronApp).',
    ].join('\n'),
    {
      url: z.string().min(1),
      event: z.enum(['open-url', 'second-instance']).optional(),
      instanceId: z.string().optional(),
    },
    async (args) => {
      const { url, event, instanceId } = args as {
        url: string;
        event?: 'open-url' | 'second-instance';
        instanceId?: string;
      };
      try {
        const result = await fireDeeplink({ url, event, instanceId });
        return jsonResult(result);
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  // ---------------------------------------------------------------------------
  // T5.7 — cold start
  // ---------------------------------------------------------------------------
  server.tool(
    'app_deeplink_simulate_cold_start',
    [
      'Stop the app and relaunch with the URL prepended to argv — emulates an OS handoff that activates the app from cold.',
      'Reuses the original app_launch options (executablePath, cwd, debug port, etc.) so resolution is identical.',
      'Returns the new connection mode and the full argv the app was relaunched with.',
    ].join('\n'),
    {
      url: z.string().min(1),
      stopTimeoutMs: z.number().optional().default(5000),
      extraArgs: z.array(z.string()).optional(),
      instanceId: z.string().optional(),
    },
    async (args) => {
      const { url, stopTimeoutMs, extraArgs, instanceId } = args as {
        url: string;
        stopTimeoutMs?: number;
        extraArgs?: string[];
        instanceId?: string;
      };
      try {
        const result = await simulateColdStart({ url, stopTimeoutMs, extraArgs, instanceId });
        return jsonResult(result);
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  // ---------------------------------------------------------------------------
  // T5.8 — assert
  // ---------------------------------------------------------------------------
  server.tool(
    'app_deeplink_assert',
    [
      'Assert that the most recent matching deep-link event was received by the app.',
      'Reads `globalThis.__deeplink__.events` from main (the fixture/app must publish this — see fixtures/deeplink-app/main.js).',
      'All provided fields must match (subset semantics for params). Walks events newest-first and throws if no match found.',
      'Sources: `open-url` (macOS), `second-instance` (Win/Linux warm-start), `argv` (cold-start initial URL).',
    ].join('\n'),
    {
      scheme: z.string().optional(),
      path: z.string().optional(),
      params: z.record(z.string(), z.string()).optional(),
      source: z.enum(['open-url', 'second-instance', 'argv']).optional(),
      instanceId: z.string().optional(),
    },
    async (args) => {
      const { scheme, path, params, source, instanceId } = args as {
        scheme?: string;
        path?: string;
        params?: Record<string, string>;
        source?: 'open-url' | 'second-instance' | 'argv';
        instanceId?: string;
      };
      try {
        const result = await assertDeeplink({ scheme, path, params, source, instanceId });
        return jsonResult(result);
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

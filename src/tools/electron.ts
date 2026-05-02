import { z } from 'zod';
import { getConnection, isCrashDetected } from '../connection.js';
import { jsonResult, errorResult } from './_format.js';
import { resolveInstanceId, runWithInstance, INSTANCE_ID_DESCRIPTION } from './_middleware.js';
import type { Telemetry } from '../telemetry.js';
import type { ToolResult } from '../types.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

export function registerElectronTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'electron_ipc_send',
    'Send a message on an IPC channel. Uses ipcRenderer in the renderer process.',
    {
      channel: z.string(),
      args: z.array(z.unknown()).optional().default([]),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { channel, args: ipcArgs, instanceId } = args as {
        channel: string;
        args: unknown[];
        instanceId?: string;
      };
      return runWithInstance(instanceId, { autoWindowSwitch: true }, async () => {
        try {
          const conn = getConnection(resolveInstanceId(instanceId));
          await conn.page.evaluate(
            ([ch, ...a]: unknown[]) => {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const ipc = (window as any).electron?.ipcRenderer
                ?? (typeof require !== 'undefined' ? (require as any)('electron')?.ipcRenderer : undefined);
              if (!ipc) throw new Error('ipcRenderer not accessible — expose it via contextBridge or enable nodeIntegration');
              ipc.send(ch, ...a);
            },
            [channel, ...ipcArgs],
          );
          return jsonResult({ sent: channel, args: ipcArgs });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  // -------------------------------------------------------------------------
  // electron_stub_dialog (T1.11 — matcher-based dialog stubs)
  //
  // Backwards compatible: omitting `match` and `responses` and supplying just
  // `{ type, returnValue }` registers a single catch-all stub (the legacy
  // behavior). Adding `match` constrains the stub to dialogs whose options
  // match by title regex and/or button content. Adding `responses` registers
  // multiple matchers in one call.
  //
  // Implementation note: this tool serializes the matcher list and dispatches
  // it into the main process via electronApp.evaluate (see the handler body
  // below). The main-process side installs a per-method router (lazily,
  // idempotently) under a globalThis key and appends the new pairs to its
  // matcher list. The matcher state lives entirely inside Electron main; this
  // host-side tool only marshals the request — it does not own router state.
  // We can't load the compiled build/mock/* into main due to require(esm)
  // limits, so the router is inlined into the eval body.
  // -------------------------------------------------------------------------

  // Match descriptor — used by both single-stub and `responses` form.
  const matchSchema = z
    .object({
      title: z.string().optional().describe('Substring or /regex/ pattern matched against dialog options.title'),
      buttons: z
        .array(z.string())
        .optional()
        .describe('Match if any of these strings is present in options.buttons'),
    })
    .optional();

  server.tool(
    'electron_stub_dialog',
    [
      'Stub native OS file pickers and dialogs before triggering them — Playwright cannot interact with native OS dialogs.',
      'Two forms:',
      '  1. Single stub: { type, returnValue, match? }. Last-wins for unmatched dialogs.',
      '  2. Multi stub:  { type, responses: [{ match?, returnValue }, ...] }. Each matcher tested in order; first match wins.',
      'When `match` is omitted, the stub catches every call to that dialog method (legacy behavior).',
      'Title may be a substring or a /regex/ literal. Buttons match if any string is found in options.buttons.',
    ].join('\n'),
    {
      type: z.enum(['open', 'save', 'message', 'question']),
      returnValue: z.unknown().optional(),
      match: matchSchema,
      responses: z
        .array(
          z.object({
            match: matchSchema,
            returnValue: z.unknown(),
          }),
        )
        .optional()
        .describe('Multiple matchers in priority order. First match wins.'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { type, returnValue, match, responses, instanceId } = args as {
        type: 'open' | 'save' | 'message' | 'question';
        returnValue?: unknown;
        match?: { title?: string; buttons?: string[] };
        responses?: Array<{ match?: { title?: string; buttons?: string[] }; returnValue: unknown }>;
        instanceId?: string;
      };

      // Normalize to a flat list of (match, returnValue) pairs.
      const pairs: Array<{ match?: { title?: string; buttons?: string[] }; returnValue: unknown }> = [];
      if (Array.isArray(responses) && responses.length > 0) {
        for (const r of responses) pairs.push({ match: r.match, returnValue: r.returnValue });
      } else {
        pairs.push({ match, returnValue });
      }

      const methodMap: Record<string, string> = {
        open: 'showOpenDialog',
        save: 'showSaveDialog',
        message: 'showMessageBox',
        question: 'showMessageBox',
      };
      const method = methodMap[type];

      try {
        const conn = getConnection(resolveInstanceId(instanceId));
        if (conn.electronApp) {
          await conn.electronApp.evaluate(
            (
              { dialog },
              payload: {
                m: string;
                pairs: Array<{ match?: { title?: string; buttons?: string[] }; returnValue: unknown }>;
              },
            ) => {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const g = globalThis as any;
              g.__electromcp_dialog_router__ ??= { originals: {}, matchers: {} };
              const router = g.__electromcp_dialog_router__;

              // Ensure the router is installed for this method exactly once.
              if (!router.matchers[payload.m]) {
                router.matchers[payload.m] = [];
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                router.originals[payload.m] = (dialog as any)[payload.m];
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                (dialog as any)[payload.m] = function routedDialog(options?: unknown): unknown {
                  // ---- match logic (mirrors src/tools/electron.ts handler) ----
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  const opts = (options ?? {}) as Record<string, any>;
                  const matchers = (router.matchers[payload.m] ?? []) as Array<{
                    match?: { title?: string; buttons?: string[] };
                    returnValue: unknown;
                  }>;
                  function titleMatches(rule: string, title: unknown): boolean {
                    if (typeof title !== 'string') return false;
                    // Recognize /pattern/flags syntax.
                    const re = rule.match(/^\/(.+)\/([a-z]*)$/i);
                    if (re) {
                      try {
                        return new RegExp(re[1], re[2]).test(title);
                      } catch {
                        return false;
                      }
                    }
                    return title.includes(rule);
                  }
                  function buttonsMatch(rule: string[], buttons: unknown): boolean {
                    if (!Array.isArray(buttons)) return false;
                    const set = new Set(buttons.map((b) => String(b)));
                    return rule.every((b) => set.has(b));
                  }
                  let chosen: { returnValue: unknown } | undefined;
                  for (const entry of matchers) {
                    const m = entry.match;
                    if (!m || (m.title === undefined && (!m.buttons || m.buttons.length === 0))) {
                      // No constraints → catch-all, but only if more specific
                      // matchers above haven't matched. Keep walking — first
                      // unconstrained entry is the fallback unless overridden
                      // by a later, more specific match.
                      if (!chosen) chosen = entry;
                      continue;
                    }
                    let ok = true;
                    if (m.title !== undefined) ok = ok && titleMatches(m.title, opts.title);
                    if (ok && m.buttons && m.buttons.length > 0) ok = ok && buttonsMatch(m.buttons, opts.buttons);
                    if (ok) {
                      chosen = entry;
                      break;
                    }
                  }
                  if (chosen) {
                    return Promise.resolve(chosen.returnValue);
                  }
                  // Nothing matched — fall through to the original implementation.
                  return router.originals[payload.m].call(dialog, options);
                };
              }

              // Append the new matcher entries.
              for (const p of payload.pairs) router.matchers[payload.m].push(p);
            },
            { m: method, pairs },
          );
        } else {
          // Renderer-side fallback (CDP attach mode).
          await conn.page.evaluate(
            (
              payload: {
                m: string;
                pairs: Array<{ match?: { title?: string; buttons?: string[] }; returnValue: unknown }>;
              },
            ) => {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const w = window as any;
              const d = w.electron?.dialog;
              if (!d) throw new Error('window.electron.dialog is not exposed — this app may not expose dialog via contextBridge');
              w.__electromcp_dialog_router__ ??= { originals: {}, matchers: {} };
              const router = w.__electromcp_dialog_router__;
              if (!router.matchers[payload.m]) {
                router.matchers[payload.m] = [];
                router.originals[payload.m] = d[payload.m];
                d[payload.m] = function routed(options?: unknown): unknown {
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  const opts = (options ?? {}) as Record<string, any>;
                  const matchers = router.matchers[payload.m] as Array<{
                    match?: { title?: string; buttons?: string[] };
                    returnValue: unknown;
                  }>;
                  function titleMatches(rule: string, title: unknown): boolean {
                    if (typeof title !== 'string') return false;
                    const re = rule.match(/^\/(.+)\/([a-z]*)$/i);
                    if (re) {
                      try { return new RegExp(re[1], re[2]).test(title); } catch { return false; }
                    }
                    return title.includes(rule);
                  }
                  function buttonsMatch(rule: string[], buttons: unknown): boolean {
                    if (!Array.isArray(buttons)) return false;
                    const set = new Set(buttons.map((b) => String(b)));
                    return rule.every((b) => set.has(b));
                  }
                  let chosen: { returnValue: unknown } | undefined;
                  for (const entry of matchers) {
                    const m = entry.match;
                    if (!m || (m.title === undefined && (!m.buttons || m.buttons.length === 0))) {
                      if (!chosen) chosen = entry;
                      continue;
                    }
                    let ok = true;
                    if (m.title !== undefined) ok = ok && titleMatches(m.title, opts.title);
                    if (ok && m.buttons && m.buttons.length > 0) ok = ok && buttonsMatch(m.buttons, opts.buttons);
                    if (ok) { chosen = entry; break; }
                  }
                  if (chosen) return Promise.resolve(chosen.returnValue);
                  return router.originals[payload.m].call(d, options);
                };
              }
              for (const p of payload.pairs) router.matchers[payload.m].push(p);
            },
            { m: method, pairs },
          );
        }
        return jsonResult({ stubbed: type, registered: pairs.length });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'electron_on_crash',
    'Wait until a renderer crash is detected or the timeout elapses.',
    {
      timeoutMs: z.number().optional().default(10000),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { timeoutMs, instanceId } = args as { timeoutMs: number; instanceId?: string };
      try {
        const id = resolveInstanceId(instanceId);
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          if (isCrashDetected(id)) return jsonResult({ crashed: true });
          await new Promise((r) => setTimeout(r, 100));
        }
        return jsonResult({ crashed: false, timedOut: true });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

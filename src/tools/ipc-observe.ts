// T4.1 + T4.2 + T4.3 + T4.4 — IPC observability tool family.
//
// Registers four MCP tools for Electron IPC inspection:
//
//   electron_ipc_listen   — start the recorder (idempotent install).
//   electron_ipc_traffic  — read recorded events with filters.
//   electron_ipc_mock     — Vitest-style handler mock (returnValue / impl / once).
//   electron_ipc_assert   — pass/fail matcher against recorded calls.
//
// Cross-process loading caveat (per T1.1's blockers note):
//   Dynamic `import()` from inside electronApp.evaluate() is blocked by
//   Electron 29 / Node 20 under Runtime.callFunctionOn. We follow the same
//   pattern as src/tools/ipc-invoke.ts and src/mock/* — every install body is
//   INLINED into the evaluate string. Types are imported from src/ipc/* for
//   the host side only.
//
// Coexistence with T1.10 (`electron_ipc_invoke`):
//   T1.10 installs its own one-time wrapper around `ipcMain.handle` that
//   tracks registrations into `__electromcp_handle_registrations__`. We use a
//   DIFFERENT global key (`__electromcp_ipc_recorder__`) and gracefully wrap
//   whatever `ipcMain.handle` currently is — so invoke-mode tracking + recorder
//   tracking + mocks all chain correctly regardless of install order.
//
// Multi-instance (T1.4):
//   Every tool accepts `instanceId` and routes via runWithInstance. Recorder
//   state lives inside that instance's main process (one Electron app per
//   instance), so isolation is automatic — no cross-instance contamination.
//
// SECURITY NOTE (intentional dynamic evaluation):
//   `electron_ipc_mock`'s `implementation` field accepts a function source
//   string. We compile it inside the main process via the Function constructor.
//   This is the standard Vitest/Jest pattern for shipping mock callbacks across
//   process boundaries — there's no other way to express an arbitrary mock
//   implementation through MCP's JSON transport. The MCP host (the AI agent)
//   is the trust boundary; if you don't trust the host, don't expose the MCP
//   server. Mocks only run inside the user's own Electron main process under
//   the same privileges as the test code itself.

import { z } from 'zod';
import { getConnection } from '../connection.js';
import { jsonResult, errorResult } from './_format.js';
import { resolveInstanceId, runWithInstance, INSTANCE_ID_DESCRIPTION } from './_middleware.js';
import { ClassifiedError } from '../errors.js';
import type { Telemetry } from '../telemetry.js';
import type { ToolResult } from '../types.js';
import type { IpcEvent } from '../ipc/recorder.js';
import { loadTraceFile, buildReplayPlan, executeReplayInMain } from '../ipc/replay.js';

type Server = {
  tool: (
    name: string,
    description: string,
    schema: unknown,
    handler: (args: unknown) => Promise<unknown>,
  ) => void;
};

// ===========================================================================
// INSTALL BODY — runs inside electronApp.evaluate().
// ===========================================================================
//
// The body must be self-contained: no closure references to host-side
// symbols, no imports. We pass it to evaluate() as a function expression and
// rely on Playwright's serialization to ship it across.
//
// Each install is idempotent — if the recorder is already in place, no-op.
// We hook `ipcMain.handle`, `ipcMain.on`, and `ipcMain.emit` at the prototype
// level so registrations made BEFORE install are also captured (we walk the
// existing handler map and rewrap entries).
// ===========================================================================

async function installRecorderInMain(
  electronApp: import('playwright').ElectronApplication,
): Promise<{ installed: boolean; existing: number }> {
  return electronApp.evaluate(async ({ ipcMain }) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g = globalThis as any;

    if (g.__electromcp_ipc_recorder__) {
      return { installed: false, existing: g.__electromcp_ipc_recorder__.events.length };
    }

    // ---- ring buffer + state container ----------------------------------
    const MAX_EVENTS = 5000;
    const recorder = {
      events: [] as Array<{
        timestamp: number;
        seq: number;
        kind: 'invoke' | 'on' | 'emit';
        channel: string;
        args: unknown[];
        returnValue?: unknown;
        error?: string;
        durationMs?: number;
        diagnostics: {
          cloneSafe: boolean;
          cloneError?: string;
          hasTransferable: boolean;
          payloadBytes: number;
        };
      }>,
      seq: 0,
      maxEvents: MAX_EVENTS,
      // Per-channel mock store (T4.3).
      mocks: new Map<
        string,
        {
          // Persistent override.
          impl: ((...args: unknown[]) => unknown) | null;
          response: { has: boolean; value: unknown };
          // Once queue — consumed FIFO before persistent.
          once: Array<
            | { kind: 'response'; value: unknown }
            | { kind: 'impl'; fn: (...args: unknown[]) => unknown }
          >;
          callCount: number;
        }
      >(),
    };
    g.__electromcp_ipc_recorder__ = recorder;

    // ---- helpers --------------------------------------------------------
    function probe(args: unknown[]): {
      cloneSafe: boolean;
      cloneError?: string;
      hasTransferable: boolean;
      payloadBytes: number;
    } {
      let cloneSafe = true;
      let cloneError: string | undefined;
      try {
        if (typeof structuredClone === 'function') {
          structuredClone(args);
        } else {
          JSON.parse(JSON.stringify(args));
        }
      } catch (err) {
        cloneSafe = false;
        cloneError = err instanceof Error ? err.message : String(err);
      }
      let hasTransferable = false;
      for (const a of args) {
        if (a == null) continue;
        if (typeof a !== 'object') continue;
        const ctor = (a as { constructor?: { name?: string } }).constructor?.name ?? '';
        if (
          ctor === 'MessagePort' ||
          ctor === 'MessagePortMain' ||
          ctor === 'ArrayBuffer' ||
          ctor === 'SharedArrayBuffer' ||
          ctor === 'ImageBitmap' ||
          ctor === 'OffscreenCanvas'
        ) {
          hasTransferable = true;
          break;
        }
      }
      let payloadBytes = 0;
      try {
        payloadBytes = JSON.stringify(args)?.length ?? 0;
      } catch {
        payloadBytes = -1;
      }
      return { cloneSafe, cloneError, hasTransferable, payloadBytes };
    }

    function record(event: {
      kind: 'invoke' | 'on' | 'emit';
      channel: string;
      args: unknown[];
      returnValue?: unknown;
      error?: string;
      durationMs?: number;
    }): void {
      recorder.seq += 1;
      recorder.events.push({
        timestamp: Date.now(),
        seq: recorder.seq,
        kind: event.kind,
        channel: event.channel,
        args: event.args,
        returnValue: event.returnValue,
        error: event.error,
        durationMs: event.durationMs,
        diagnostics: probe(event.args),
      });
      if (recorder.events.length > recorder.maxEvents) {
        recorder.events.splice(0, recorder.events.length - recorder.maxEvents);
      }
    }

    // ---- ipcMain.handle wrapper -----------------------------------------
    // Wrap whatever `ipcMain.handle` currently is (T1.10 may have replaced it
    // with their own tracker — chain through whichever wrapper is present).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ipcAny = ipcMain as any;
    const origHandle = ipcAny.handle.bind(ipcMain);

    function wrappedListener(
      channel: string,
      original: (...args: unknown[]) => unknown,
    ): (event: unknown, ...args: unknown[]) => unknown {
      return async function (event: unknown, ...args: unknown[]): Promise<unknown> {
        const start = Date.now();

        // ---- mock substitution (T4.3) -------------------------------
        const mock = recorder.mocks.get(channel);
        if (mock) {
          mock.callCount += 1;
          let chosen: { kind: 'response' | 'impl'; payload: unknown } | null = null;
          if (mock.once.length > 0) {
            const next = mock.once.shift()!;
            chosen =
              next.kind === 'response'
                ? { kind: 'response', payload: next.value }
                : { kind: 'impl', payload: next.fn };
          } else if (mock.impl) {
            chosen = { kind: 'impl', payload: mock.impl };
          } else if (mock.response.has) {
            chosen = { kind: 'response', payload: mock.response.value };
          }

          if (chosen) {
            try {
              const value =
                chosen.kind === 'response'
                  ? chosen.payload
                  : await (chosen.payload as (...a: unknown[]) => unknown)(...args);
              record({ kind: 'invoke', channel, args, returnValue: value, durationMs: Date.now() - start });
              return value;
            } catch (err) {
              const message = err instanceof Error ? err.message : String(err);
              record({ kind: 'invoke', channel, args, error: message, durationMs: Date.now() - start });
              throw err;
            }
          }
        }

        // ---- pass-through to real handler ---------------------------
        try {
          const value = await original(event, ...args);
          record({ kind: 'invoke', channel, args, returnValue: value, durationMs: Date.now() - start });
          return value;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          record({ kind: 'invoke', channel, args, error: message, durationMs: Date.now() - start });
          throw err;
        }
      };
    }

    ipcAny.handle = function (channel: string, listener: (...a: unknown[]) => unknown) {
      const wrapped = wrappedListener(channel, listener);
      return origHandle(channel, wrapped);
    };

    // ---- rewrap any handlers that were registered BEFORE install -------
    // Electron stores invoke handlers in a private Map at `_invokeHandlers`.
    // Walk it and replace each entry with our wrapper.
    const invokeHandlers: Map<string, (...a: unknown[]) => unknown> | undefined =
      ipcAny._invokeHandlers;
    let existing = 0;
    if (invokeHandlers && typeof invokeHandlers.forEach === 'function') {
      existing = invokeHandlers.size;
      const snapshot: Array<[string, (...a: unknown[]) => unknown]> = [];
      invokeHandlers.forEach((fn, ch) => snapshot.push([ch, fn]));
      for (const [ch, fn] of snapshot) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if ((fn as any).__electromcp_wrapped__) continue;
        const wrapped = wrappedListener(ch, fn);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (wrapped as any).__electromcp_wrapped__ = true;
        invokeHandlers.set(ch, wrapped);
      }
    }

    // ---- ipcMain.on wrapper --------------------------------------------
    const origOn = ipcAny.on.bind(ipcMain);
    ipcAny.on = function (channel: string, listener: (...a: unknown[]) => unknown) {
      const wrapped = function (event: unknown, ...args: unknown[]): unknown {
        try {
          const result = listener(event, ...args);
          record({ kind: 'on', channel, args });
          return result;
        } catch (err) {
          record({
            kind: 'on',
            channel,
            args,
            error: err instanceof Error ? err.message : String(err),
          });
          throw err;
        }
      };
      return origOn(channel, wrapped);
    };

    // ---- ipcMain.emit wrapper ------------------------------------------
    const origEmit = ipcAny.emit.bind(ipcMain);
    ipcAny.emit = function (channel: string, ...args: unknown[]) {
      try {
        const visibleArgs = args.length > 0 ? args.slice(1) : args;
        record({ kind: 'emit', channel, args: visibleArgs });
      } catch {
        // never block emit on recorder failure
      }
      return origEmit(channel, ...args);
    };

    return { installed: true, existing };
  });
}

// ---------------------------------------------------------------------------
// Tool registration
// ---------------------------------------------------------------------------

export function registerIpcObserveTools(server: Server, _telemetry: Telemetry): void {
  // -------------------------------------------------------------------------
  // T4.1 — electron_ipc_listen
  // -------------------------------------------------------------------------
  server.tool(
    'electron_ipc_listen',
    [
      'Start recording all ipcMain IPC traffic (invoke, on, emit) into a ring buffer (T4.1).',
      'Idempotent — calling twice is a no-op. Wraps ipcMain.handle/on/emit at the prototype level',
      'so registrations made before AND after install are captured. Use electron_ipc_traffic to',
      'read recorded events. Channel filter (regex) can narrow what subsequent traffic reads return.',
      'Limitations: ipcRenderer.send from a context-isolated renderer with no preload is observable',
      'only when the main process registers ipcMain.on for that channel. Outbound webContents.send',
      '(main → renderer) is not observed in this version.',
    ].join('\n'),
    {
      channels: z
        .array(z.string())
        .optional()
        .describe('Substring/regex channel filters. Applied at read-time, not install-time.'),
      since: z
        .number()
        .optional()
        .describe('Wall-clock ms — only events at-or-after this timestamp are returned by traffic reads.'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (raw): Promise<ToolResult> => {
      const { channels, since, instanceId } = raw as {
        channels?: string[];
        since?: number;
        instanceId?: string;
      };
      return runWithInstance(instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const conn = getConnection(resolveInstanceId(instanceId));
          if (!conn.electronApp) {
            throw new ClassifiedError(
              'invalid_input',
              'electron_ipc_listen requires launch mode (electronApp). CDP-attach connections cannot evaluate in main process.',
            );
          }
          const result = await installRecorderInMain(conn.electronApp);
          return jsonResult({
            listening: true,
            recorderId: `${resolveInstanceId(instanceId)}::ipc-recorder`,
            installedNow: result.installed,
            existingHandlersWrapped: result.existing,
            filters: { channels: channels ?? null, since: since ?? null },
          });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  // -------------------------------------------------------------------------
  // T4.2 — electron_ipc_traffic
  // -------------------------------------------------------------------------
  server.tool(
    'electron_ipc_traffic',
    [
      'Return recorded IPC events with timestamps and serialization-boundary diagnostics (T4.2).',
      'Each event includes: kind (invoke/on/emit), channel, args, returnValue (invoke only),',
      'durationMs (invoke only), error (if handler threw), and diagnostics:',
      '  { cloneSafe, cloneError, hasTransferable, payloadBytes }.',
      'cloneSafe is a structuredClone round-trip probe — false means the args would not survive',
      "Electron's IPC serializer cleanly. hasTransferable flags MessagePort/ArrayBuffer/etc.",
      'Requires electron_ipc_listen to have been called first; returns an empty trace if not.',
    ].join('\n'),
    {
      channel: z.string().optional().describe('Substring filter on event channel.'),
      since: z.number().optional().describe('Wall-clock ms — only events at-or-after this timestamp.'),
      limit: z.number().int().positive().optional().describe('Max events to return (default 500).'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (raw): Promise<ToolResult> => {
      const { channel, since, limit, instanceId } = raw as {
        channel?: string;
        since?: number;
        limit?: number;
        instanceId?: string;
      };
      return runWithInstance(instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const conn = getConnection(resolveInstanceId(instanceId));
          if (!conn.electronApp) {
            throw new ClassifiedError(
              'invalid_input',
              'electron_ipc_traffic requires launch mode (electronApp). CDP-attach connections cannot evaluate in main process.',
            );
          }
          const cap = limit ?? 500;
          const traffic = await conn.electronApp.evaluate(
            (_main, payload: { channel?: string; since?: number; limit: number }) => {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const g = globalThis as any;
              const recorder = g.__electromcp_ipc_recorder__;
              if (!recorder) {
                return { installed: false, events: [], totalRecorded: 0 };
              }
              const all: IpcEvent[] = recorder.events;
              const filtered = all.filter((e: IpcEvent) => {
                if (payload.channel && !e.channel.includes(payload.channel)) return false;
                if (payload.since && e.timestamp < payload.since) return false;
                return true;
              });
              const slice = filtered.slice(-payload.limit);
              return {
                installed: true,
                events: slice,
                totalRecorded: all.length,
                filtered: filtered.length,
              };
            },
            { channel, since, limit: cap },
          );
          return jsonResult({
            ...traffic,
            note: !traffic.installed
              ? 'Recorder not installed yet — call electron_ipc_listen first.'
              : undefined,
          });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  // -------------------------------------------------------------------------
  // T4.3 — electron_ipc_mock
  // -------------------------------------------------------------------------
  server.tool(
    'electron_ipc_mock',
    [
      'Vitest-style mock for ipcMain.handle handlers (T4.3).',
      'Override the return value (response) or full implementation of a registered ipc-invoke channel.',
      'When `once: true` the mock is single-use (consumed FIFO from a once-queue, then falls back',
      'to the persistent mock or the real handler). `implementation` is a JS function source string',
      'compiled inside the main process; it receives the IPC args (POST-event).',
      'Requires electron_ipc_listen to have installed the recorder first (auto-installed on first mock).',
    ].join('\n'),
    {
      channel: z.string(),
      response: z.unknown().optional().describe('Static return value. Mutually exclusive with `implementation`.'),
      implementation: z
        .string()
        .optional()
        .describe('Function source: "(arg) => arg * 2". Mutually exclusive with `response`.'),
      once: z.boolean().optional().describe('When true, consume the mock after a single invocation.'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (raw): Promise<ToolResult> => {
      const { channel, response, implementation, once, instanceId } = raw as {
        channel: string;
        response?: unknown;
        implementation?: string;
        once?: boolean;
        instanceId?: string;
      };
      if (response !== undefined && implementation !== undefined) {
        return errorResult(
          new ClassifiedError(
            'invalid_input',
            'Provide either `response` or `implementation`, not both.',
          ),
        );
      }
      return runWithInstance(instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const conn = getConnection(resolveInstanceId(instanceId));
          if (!conn.electronApp) {
            throw new ClassifiedError(
              'invalid_input',
              'electron_ipc_mock requires launch mode (electronApp).',
            );
          }
          await installRecorderInMain(conn.electronApp);

          const result = await conn.electronApp.evaluate(
            (
              _main,
              payload: {
                channel: string;
                response: unknown;
                hasResponse: boolean;
                implementation?: string;
                once?: boolean;
              },
            ) => {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const g = globalThis as any;
              const recorder = g.__electromcp_ipc_recorder__;
              if (!recorder) return { ok: false, reason: 'recorder_not_installed' };

              let entry = recorder.mocks.get(payload.channel);
              if (!entry) {
                entry = {
                  impl: null,
                  response: { has: false, value: undefined },
                  once: [],
                  callCount: 0,
                };
                recorder.mocks.set(payload.channel, entry);
              }

              // Compile the user-supplied function source. This is the
              // standard mock-shipping pattern (Vitest/Jest do equivalent
              // work via vm.compileFunction). See the file header SECURITY
              // NOTE for the trust-boundary rationale.
              let implFn: ((...a: unknown[]) => unknown) | null = null;
              if (typeof payload.implementation === 'string') {
                try {
                  // eslint-disable-next-line @typescript-eslint/no-implied-eval, no-new-func
                  const factory = new Function(`return (${payload.implementation});`);
                  const candidate = factory();
                  if (typeof candidate !== 'function') {
                    return { ok: false, reason: 'implementation_not_a_function' };
                  }
                  implFn = candidate;
                } catch (err) {
                  return {
                    ok: false,
                    reason: 'implementation_compile_failed',
                    message: err instanceof Error ? err.message : String(err),
                  };
                }
              }

              if (payload.once) {
                if (implFn) {
                  entry.once.push({ kind: 'impl', fn: implFn });
                } else if (payload.hasResponse) {
                  entry.once.push({ kind: 'response', value: payload.response });
                } else {
                  return { ok: false, reason: 'once_requires_response_or_impl' };
                }
              } else {
                if (implFn) {
                  entry.impl = implFn;
                } else if (payload.hasResponse) {
                  entry.response = { has: true, value: payload.response };
                } else {
                  // No persistent override + no once → treat as "clear the mock".
                  entry.impl = null;
                  entry.response = { has: false, value: undefined };
                }
              }
              return {
                ok: true,
                channel: payload.channel,
                hasPersistent: !!entry.impl || entry.response.has,
                onceQueued: entry.once.length,
              };
            },
            {
              channel,
              response,
              hasResponse: response !== undefined,
              implementation,
              once,
            },
          );

          if (!result?.ok) {
            const r = result as { reason?: string; message?: string };
            throw new ClassifiedError(
              'invalid_input',
              `electron_ipc_mock failed: ${r.reason}${r.message ? ` (${r.message})` : ''}`,
            );
          }
          return jsonResult(result);
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  // -------------------------------------------------------------------------
  // T4.4 — electron_ipc_assert
  // -------------------------------------------------------------------------
  server.tool(
    'electron_ipc_assert',
    [
      'Pass/fail assertion against the IPC traffic recorder (T4.4).',
      '`calledWith` is a deep-equal match against the recorded args (post-event for invoke).',
      'Use either `calledTimes` (exact) or `calledWith` (matches at least once) or both.',
      'Returns { passed: boolean, calls: number, matches: number, sample: IpcEvent[] }.',
      "Reads from electron_ipc_listen's ring buffer — call listen first.",
    ].join('\n'),
    {
      channel: z.string(),
      calledWith: z.array(z.unknown()).optional().describe('Deep-equal expected args.'),
      calledTimes: z.number().int().nonnegative().optional().describe('Exact expected call count.'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (raw): Promise<ToolResult> => {
      const { channel, calledWith, calledTimes, instanceId } = raw as {
        channel: string;
        calledWith?: unknown[];
        calledTimes?: number;
        instanceId?: string;
      };
      return runWithInstance(instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const conn = getConnection(resolveInstanceId(instanceId));
          if (!conn.electronApp) {
            throw new ClassifiedError(
              'invalid_input',
              'electron_ipc_assert requires launch mode (electronApp).',
            );
          }
          const out = await conn.electronApp.evaluate(
            (
              _main,
              payload: { channel: string; calledWith?: unknown[]; calledTimes?: number },
            ) => {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const g = globalThis as any;
              const recorder = g.__electromcp_ipc_recorder__;
              if (!recorder) {
                return {
                  installed: false,
                  passed: false,
                  reason: 'recorder_not_installed',
                  calls: 0,
                  matches: 0,
                  sample: [],
                };
              }
              const all: IpcEvent[] = recorder.events;
              const onChannel = all.filter((e: IpcEvent) => e.channel === payload.channel);

              function eq(a: unknown, b: unknown): boolean {
                try {
                  return JSON.stringify(a) === JSON.stringify(b);
                } catch {
                  return false;
                }
              }

              let matches = onChannel.length;
              if (payload.calledWith) {
                matches = onChannel.filter((e: IpcEvent) => eq(e.args, payload.calledWith)).length;
              }

              let passed = true;
              const reasons: string[] = [];
              if (typeof payload.calledTimes === 'number') {
                const expected = payload.calledTimes;
                const actual = payload.calledWith ? matches : onChannel.length;
                if (actual !== expected) {
                  passed = false;
                  reasons.push(`calledTimes: expected ${expected}, got ${actual}`);
                }
              } else if (payload.calledWith) {
                if (matches === 0) {
                  passed = false;
                  reasons.push('calledWith: no matching call recorded');
                }
              } else {
                if (onChannel.length === 0) {
                  passed = false;
                  reasons.push('channel never called');
                }
              }

              return {
                installed: true,
                passed,
                reasons,
                calls: onChannel.length,
                matches,
                sample: onChannel.slice(-5),
              };
            },
            { channel, calledWith, calledTimes },
          );
          return jsonResult(out);
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  // -------------------------------------------------------------------------
  // T4.5 — electron_ipc_replay
  // -------------------------------------------------------------------------
  server.tool(
    'electron_ipc_replay',
    [
      'Replay a recorded IPC trace (from electron_ipc_traffic) into the running app (T4.5).',
      'For each invoke event, primes the T4.3 mock store with a single-shot response so the next',
      'matching invoke resolves to the captured returnValue (errors replay as throws preserving the',
      'recorded message). For on/emit events, calls ipcMain.emit at the captured timestamp scaled',
      'by `speed` (1.0 = real-time, 2.0 = double-speed, 0 = as-fast-as-possible).',
      '`channels` is an optional whitelist applied at plan time. Auto-installs the recorder if needed.',
      'Reuses the existing connection — does not require app re-launch.',
    ].join('\n'),
    {
      traceFile: z
        .string()
        .describe('Absolute path to a JSON trace file (output of electron_ipc_traffic, or a bare IpcEvent[]).'),
      channels: z
        .array(z.string())
        .optional()
        .describe('Whitelist of channel names to replay. Other channels are skipped.'),
      speed: z
        .number()
        .nonnegative()
        .optional()
        .describe('Playback speed multiplier. 1.0 = real-time, 0 = no delays. Default: 1.0.'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (raw): Promise<ToolResult> => {
      const { traceFile, channels, speed, instanceId } = raw as {
        traceFile: string;
        channels?: string[];
        speed?: number;
        instanceId?: string;
      };
      return runWithInstance(instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const conn = getConnection(resolveInstanceId(instanceId));
          if (!conn.electronApp) {
            throw new ClassifiedError(
              'invalid_input',
              'electron_ipc_replay requires launch mode (electronApp). CDP-attach connections cannot evaluate in main process.',
            );
          }

          // Auto-install recorder so the mock store exists. Idempotent.
          await installRecorderInMain(conn.electronApp);

          const trace = await loadTraceFile(traceFile);
          const { plan, skipped } = buildReplayPlan(trace.events, { channels, speed });

          if (plan.length === 0) {
            return jsonResult({
              traceFile,
              scheduled: 0,
              invokesPrimed: 0,
              emitsDispatched: 0,
              skipped,
              totalDurationMs: 0,
              note:
                trace.events.length === 0
                  ? 'Trace file contained zero events.'
                  : 'Channel filter excluded every event.',
            });
          }

          const dispatch = await executeReplayInMain(conn.electronApp, plan);

          const planSummary = plan.map((item) => ({
            index: item.index,
            delayMs: item.delayMs,
            kind: item.event.kind,
            channel: item.event.channel,
            action: (item.event.kind === 'invoke' ? 'mock_primed' : 'emitted') as
              | 'mock_primed'
              | 'emitted',
          }));

          return jsonResult({
            traceFile,
            scheduled: plan.length,
            invokesPrimed: dispatch.invokesPrimed,
            emitsDispatched: dispatch.emitsDispatched,
            skipped,
            totalDurationMs: dispatch.totalDurationMs,
            errors: dispatch.errors,
            plan: planSummary,
          });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );
}

// T4.5 — IPC traffic replay.
//
// HOST-SIDE COMPONENT (entry point) + INLINED MAIN-PROCESS PAYLOAD.
//
// Goal: take a trace file produced by `electron_ipc_traffic` and re-emit those
// events into the running app's main process. Two playback modes per event:
//
//   - kind === 'invoke': prime the existing T4.3 mock store with a `once` entry
//     so the next call on that channel resolves to the captured returnValue
//     (or rejects with the captured error). This works for canned responses
//     during regression replay — the renderer/test invokes the channel and
//     gets back the recorded value, in order.
//
//   - kind === 'on' | 'emit': call `ipcMain.emit(channel, fakeEvent, ...args)`
//     at the captured timestamp (relative to t0, divided by `speed`).
//
// Trace file format (matches what `electron_ipc_traffic` writes when its JSON
// response is saved):
//   {
//     installed: boolean,
//     events: IpcEvent[],
//     totalRecorded: number,
//     filtered?: number
//   }
// or a bare `IpcEvent[]` for hand-crafted traces. Both are accepted.
//
// Cross-process loading pattern: same as the rest of src/ipc/* — host-side
// types here, inlined install body shipped via electronApp.evaluate(). No
// re-launch required; reuses the existing recorder/mock store installed by
// `electron_ipc_listen` and auto-installs it if not yet present.

import { promises as fs } from 'fs';
import type { IpcEvent } from './recorder.js';

/**
 * Trace-file shape accepted by the replay engine.
 *
 * The engine accepts the full `electron_ipc_traffic` response or a bare events
 * array (handy for hand-built fixtures).
 */
export interface IpcTraceFile {
  installed?: boolean;
  events: IpcEvent[];
  totalRecorded?: number;
  filtered?: number;
}

export interface ReplayPlanItem {
  /** Index in the trace events array. */
  index: number;
  /** ms after replay-start when this event fires (0 = immediate). */
  delayMs: number;
  event: IpcEvent;
}

export interface ReplayResult {
  /** How many events the engine queued for playback. */
  scheduled: number;
  /** How many invoke events primed the mock store. */
  invokesPrimed: number;
  /** How many on/emit events were re-emitted. */
  emitsDispatched: number;
  /** Channels that were skipped because of the `channels` filter. */
  skipped: number;
  /** Wall-clock ms the replay took end-to-end. */
  totalDurationMs: number;
  /** Per-event detail for diagnostics. */
  plan: Array<{
    index: number;
    delayMs: number;
    kind: IpcEvent['kind'];
    channel: string;
    action: 'mock_primed' | 'emitted' | 'skipped';
    error?: string;
  }>;
}

/**
 * Read a trace file from disk and validate the shape.
 *
 * Throws if the file isn't valid JSON or doesn't contain an events array.
 */
export async function loadTraceFile(traceFile: string): Promise<IpcTraceFile> {
  const raw = await fs.readFile(traceFile, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `Failed to parse trace file ${traceFile}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (Array.isArray(parsed)) {
    return { events: parsed as IpcEvent[] };
  }
  if (parsed && typeof parsed === 'object' && Array.isArray((parsed as IpcTraceFile).events)) {
    return parsed as IpcTraceFile;
  }
  throw new Error(
    `Trace file ${traceFile} is missing an "events" array (got ${typeof parsed}). Expected output of electron_ipc_traffic or a bare IpcEvent[].`,
  );
}

/**
 * Build the replay plan from raw events. Pure host-side function — used by
 * the tool entry-point and exported for test inspection.
 *
 * `speed > 0` divides the captured inter-event gap (1.0 = real-time, 2.0 =
 * twice as fast). `speed === 0` collapses every gap to zero (as-fast-as
 * possible, useful for deterministic CI replay).
 *
 * `channels` is an inclusive whitelist applied at plan time. Events with a
 * non-matching channel are dropped from the plan entirely.
 */
export function buildReplayPlan(
  events: IpcEvent[],
  opts: { channels?: string[]; speed?: number },
): { plan: ReplayPlanItem[]; skipped: number } {
  if (events.length === 0) return { plan: [], skipped: 0 };

  const channelFilter = opts.channels && opts.channels.length > 0 ? opts.channels : null;
  const speed = typeof opts.speed === 'number' ? opts.speed : 1;

  // Anchor at the first event's timestamp so the first scheduled item fires
  // immediately. This is the same convention as Playwright's HAR replay.
  const t0 = events[0]!.timestamp;

  const plan: ReplayPlanItem[] = [];
  let skipped = 0;
  for (let i = 0; i < events.length; i++) {
    const event = events[i]!;
    if (channelFilter && !channelFilter.includes(event.channel)) {
      skipped += 1;
      continue;
    }
    const rawDelta = Math.max(0, event.timestamp - t0);
    const delayMs = speed === 0 ? 0 : rawDelta / speed;
    plan.push({ index: i, delayMs, event });
  }
  return { plan, skipped };
}

/**
 * Inlined install body — runs inside electronApp.evaluate().
 *
 * Stages every event into either:
 *   - the mock store's `once` queue (for invoke events), or
 *   - a setTimeout-driven re-emit (for on/emit events)
 *
 * Reuses the recorder's mock store (installed by T4.3) so primed responses
 * are consumed by the same wrappers that capture the resulting traffic.
 *
 * Critically, this function is exported so the MCP tool can ship it across
 * the process boundary; it must remain self-contained (no closure refs, no
 * imports inside the body).
 */
export async function executeReplayInMain(
  electronApp: import('playwright').ElectronApplication,
  plan: ReplayPlanItem[],
): Promise<{
  invokesPrimed: number;
  emitsDispatched: number;
  totalDurationMs: number;
  errors: Array<{ index: number; channel: string; error: string }>;
}> {
  return electronApp.evaluate(
    async (
      { ipcMain },
      payload: {
        plan: Array<{
          index: number;
          delayMs: number;
          event: IpcEvent;
        }>;
      },
    ) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const g = globalThis as any;
      const recorder = g.__electromcp_ipc_recorder__;
      if (!recorder) {
        throw new Error(
          'replay requires the IPC recorder to be installed first (call electron_ipc_listen).',
        );
      }

      const start = Date.now();
      let invokesPrimed = 0;
      let emitsDispatched = 0;
      const errors: Array<{ index: number; channel: string; error: string }> = [];

      // ---- Stage 1: prime invoke mocks ---------------------------------
      // We push every captured invoke into the mock-store's `once` queue in
      // chronological order. The `wrappedListener` in the recorder consumes
      // entries FIFO before falling back to the persistent or real handler.
      // This means N captured invokes on `echo` produce N queued responses
      // that get drained in order by the next N invocations.
      for (const item of payload.plan) {
        if (item.event.kind !== 'invoke') continue;
        let entry = recorder.mocks.get(item.event.channel);
        if (!entry) {
          entry = {
            impl: null,
            response: { has: false, value: undefined },
            once: [],
            callCount: 0,
          };
          recorder.mocks.set(item.event.channel, entry);
        }
        if (item.event.error !== undefined) {
          // Replay a captured failure: implementation that throws the same
          // message. Tests can assert .error on the replayed traffic.
          const message = String(item.event.error);
          entry.once.push({
            kind: 'impl',
            fn: () => {
              throw new Error(message);
            },
          });
        } else {
          entry.once.push({ kind: 'response', value: item.event.returnValue });
        }
        invokesPrimed += 1;
      }

      // ---- Stage 2: schedule on/emit dispatch --------------------------
      // We need to wait for the longest delayMs (so callers can rely on the
      // returned totalDurationMs being accurate). Promises let us run all
      // delayed emits in parallel and await them at once.
      const dispatches: Promise<void>[] = [];
      for (const item of payload.plan) {
        if (item.event.kind === 'invoke') continue;
        const fakeEvent = {
          sender: null,
          senderFrame: null,
          processId: -1,
          frameId: -1,
          _electromcp_replay: true,
        };
        const channel = item.event.channel;
        const args = item.event.args;
        const idx = item.index;

        dispatches.push(
          new Promise<void>((resolve) => {
            const fire = () => {
              try {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                (ipcMain as any).emit(channel, fakeEvent, ...args);
                emitsDispatched += 1;
              } catch (err) {
                errors.push({
                  index: idx,
                  channel,
                  error: err instanceof Error ? err.message : String(err),
                });
              }
              resolve();
            };
            if (item.delayMs <= 0) {
              fire();
            } else {
              setTimeout(fire, item.delayMs);
            }
          }),
        );
      }

      await Promise.all(dispatches);

      return {
        invokesPrimed,
        emitsDispatched,
        totalDurationMs: Date.now() - start,
        errors,
      };
    },
    { plan },
  );
}

// T4.1 + T4.2 — IPC traffic recorder.
//
// MAIN-PROCESS COMPONENT.
//
// Goal: hook every `ipcMain.handle` invocation and every `ipcMain.emit` /
// inbound `send` so the MCP layer can pull a structured trace via
// `electron_ipc_traffic`. WDIO and Spectron historically lacked this — the
// long-running #91 issue on Spectron asked for IPC observability and was never
// closed. This is one of v2.0's named moats.
//
// CROSS-PROCESS LOADING PATTERN
// -----------------------------
// Per T1.1's blocker note, dynamic `import()` inside `electronApp.evaluate()`
// fails on Electron 29 / Node 20 (no ESM-from-CJS bridge under
// Runtime.callFunctionOn). The substrate (src/mock/*) inlines its install
// logic into the evaluate body for that reason; T1.10 does the same.
//
// We follow that pattern here: the install routine is INLINED inside
// `electronApp.evaluate()` from the MCP-tool layer (src/tools/ipc-observe.ts).
// This module exports the JSON-serializable types and helper functions that
// run on the main side via `globalThis.__electromcp_ipc_recorder__`.
//
// What we observe
// ---------------
// 1. `ipcMain.handle(channel, listener)` — every registration is wrapped so
//    the resulting handler logs every invocation (channel, args, return,
//    timing) into the ring buffer.
//
// 2. `ipcMain.on(channel, listener)` — every registration is wrapped to log
//    inbound `ipcRenderer.send` traffic. (We can't observe the send-side
//    directly without preload injection; the receive-side is functionally
//    equivalent for assertion purposes.)
//
// 3. `ipcMain.emit(channel, event, ...args)` — wrapped at the prototype level
//    so any synthetic emits also land in the ring buffer.
//
// What we CAN'T observe
// ---------------------
// - `ipcRenderer.send` from a renderer with `contextIsolation: true` and no
//   preload exposing IPC: nothing reaches main-side hooks unless ipcMain.on
//   is registered. We see what ipcMain sees — that's the structurally honest
//   answer. Surface this in the tool's response so callers know.
// - Direct `MessagePortMain` traffic between main and renderer that doesn't
//   pass through the ipcMain channels.
// - `webContents.send` in the OUTBOUND direction (main → renderer): we'd need
//   to wrap every BrowserWindow's webContents, doable but deferred.
//
// Serialization-boundary diagnostics
// ----------------------------------
// Each event captures:
//   - `cloneSafe`: best-effort `structuredClone` round-trip on the args. If it
//     throws, we record `false` with the error message. Caveat: structuredClone
//     is available in Node 17+; Electron 29 ships Node 20.
//   - `hasTransferable`: scan args for MessagePort / ArrayBuffer / Transferable
//     instances, which Electron's IPC transports cannot serialize through the
//     standard channel (need `postMessage` with transfer list).
//   - `payloadBytes`: approximate size after JSON.stringify (may differ from
//     wire format; useful for relative comparison).

// ---------------------------------------------------------------------------
// Public types — also defined identically inline inside evaluate() bodies
// because main-process code can't import this TS module directly.
// ---------------------------------------------------------------------------

export type IpcKind = 'invoke' | 'on' | 'emit';

export interface IpcSerializationDiagnostics {
  /** Whether structuredClone(args) round-trips without throwing. */
  cloneSafe: boolean;
  /** Reason structuredClone failed, if cloneSafe === false. */
  cloneError?: string;
  /** Whether any arg looks like a MessagePort / Transferable. */
  hasTransferable: boolean;
  /** Approximate payload size in bytes (post-JSON.stringify). */
  payloadBytes: number;
}

export interface IpcEvent {
  /** Wall-clock ms when the call entered the recorder. */
  timestamp: number;
  /** Monotonic per-process sequence number. */
  seq: number;
  /** What kind of IPC traffic this is. */
  kind: IpcKind;
  /** The IPC channel name. */
  channel: string;
  /** Listener arguments (post-event for `on`/`emit`, post-event for `invoke`). */
  args: unknown[];
  /** Resolved return value (only meaningful for `invoke`). */
  returnValue?: unknown;
  /** Error message if the handler/listener threw. */
  error?: string;
  /** Time the handler took, in ms. Only set for `invoke`. */
  durationMs?: number;
  /** Serialization-boundary diagnostics. */
  diagnostics: IpcSerializationDiagnostics;
}

// ---------------------------------------------------------------------------
// MAX_EVENTS — ring buffer cap.
// 5_000 events ≈ a long debugging session. Tunable via env var if needed
// (read at install time inside the evaluate body).
// ---------------------------------------------------------------------------

export const DEFAULT_MAX_EVENTS = 5000;

// ---------------------------------------------------------------------------
// Helpers (typed, host-side; mirrored inline on the main side)
// ---------------------------------------------------------------------------

/**
 * Best-effort structuredClone-safety probe. Used by tests; the inline mirror
 * in the evaluate body does the same job on the main side.
 */
export function probeSerialization(args: unknown[]): IpcSerializationDiagnostics {
  let cloneSafe = true;
  let cloneError: string | undefined;
  try {
    if (typeof structuredClone === 'function') {
      structuredClone(args);
    } else {
      // Fallback — JSON probe (less strict, but better than nothing).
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

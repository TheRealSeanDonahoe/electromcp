// T4.3 — IPC handler mock.
//
// Wraps the substrate to specifically target `ipcMain.handle` registrations.
//
// Why a dedicated module?
// -----------------------
// `ipcMain.handle` registrations live in Electron's private `_invokeHandlers`
// Map (the same one T1.10 walks for invoke). The mock substrate (`installSpy`)
// targets a property on a static object — for ipcMain handlers we need to
// (a) intercept the registration site and (b) override the lookup so subsequent
// invokes hit our mock. Both things have to happen inside the main process.
//
// Like the rest of the mock substrate, this module exports types only; the
// actual install logic is INLINED inside `electronApp.evaluate()` from
// `src/tools/ipc-observe.ts` because Electron 29 + Node 20 + structured-clone
// transport blocks dynamic imports under Runtime.callFunctionOn.
//
// Conceptually the mock store (`globalThis.__electromcp_ipc_mocks__`) holds:
//   - per-channel queues for `mockReturnValueOnce` / `mockImplementationOnce`,
//   - per-channel persistent overrides for `mockReturnValue` / `mockImplementation`,
//   - call counts per channel.
//
// The wrapper around `ipcMain.handle` checks the mock store first; if a mock
// is configured for the channel it's used in place of the real handler.

export type IpcMockMode = 'returnValue' | 'implementation';

export interface IpcMockSpec {
  channel: string;
  /** Static value returned (or resolved) from invoke. */
  response?: unknown;
  /**
   * Function source string evaluated inside the main process. Receives the
   * IPC args (POST-event, since invoke handlers get `(event, ...args)`). Must
   * return JSON-serializable.
   */
  implementation?: string;
  /** When true, mock is consumed after a single invocation. */
  once?: boolean;
}

export interface IpcMockSnapshot {
  channel: string;
  callCount: number;
  remainingOnce: number;
  hasPersistent: boolean;
}

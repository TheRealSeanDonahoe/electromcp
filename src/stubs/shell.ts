// T3.4 — shell.openExternal stub installer (auto-mode wiring).
//
// COORDINATION WITH T2.2 (sugar agent):
// The sugar tool `electron_shell_open_external` already installs a capture
// interceptor on `globalThis.__electromcp_shell_external__` (shape:
// { installed, original, captured: string[], mode: 'capture'|'noop' }).
//
// This module DOES NOT register a competing tool. It only ships the
// auto-mode bootstrap installer that T3.5 will call at app launch when
// stubMode is 'auto'. The installer reuses the SAME global symbol +
// the SAME registry shape, so a tool call after auto-install accumulates
// into the array T2.2 expects.

/** Main-process: install in auto mode. Idempotent. Reuses T2.2 registry. */
export function installShellStubInMain(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  electron: any,
  arg: { mode: 'capture' | 'pass-through' },
): { installed: boolean; alreadyInstalled: boolean; mode: string } {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  // Map our public mode names onto T2.2's registry vocabulary:
  //   'capture' → 'capture' (recorder, no browser)
  //   'pass-through' → installed but call delegates to original
  const SYM = '__electromcp_shell_external__';
  const shell = electron.shell;
  if (!shell || typeof shell.openExternal !== 'function') {
    throw new Error('electron.shell.openExternal not available — stub install aborted');
  }

  if (g[SYM] && g[SYM].installed) {
    // T2.2's tool already installed. Just sync the mode.
    g[SYM].mode = arg.mode === 'pass-through' ? 'real' : 'capture';
    return { installed: false, alreadyInstalled: true, mode: arg.mode };
  }

  // Initialise the T2.2-shaped registry.
  if (!g[SYM]) {
    g[SYM] = {
      installed: false,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      original: shell.openExternal.bind(shell) as (u: string) => Promise<void>,
      captured: [] as string[],
      mode: arg.mode === 'pass-through' ? 'real' : 'capture',
    };
  }
  const slot = g[SYM];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  shell.openExternal = async function (u: string): Promise<void> {
    if (slot.mode === 'real') {
      return slot.original(u);
    }
    if (slot.mode === 'noop') {
      // Silently swallow — no record, no open.
      return;
    }
    // 'capture' — record, do not open.
    slot.captured.push(String(u));
  };
  slot.installed = true;
  return { installed: true, alreadyInstalled: false, mode: arg.mode };
}

/** Main-process: read the captured calls (uses T2.2 registry). */
export function getShellCallsInMain(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  _electron: any,
): { installed: boolean; mode: string | null; calls: Array<{ url: string }> } {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  const slot = g.__electromcp_shell_external__;
  if (!slot || !slot.installed) {
    return { installed: false, mode: null, calls: [] };
  }
  return {
    installed: true,
    mode: slot.mode,
    calls: ((slot.captured as string[]) ?? []).map((u) => ({ url: String(u) })),
  };
}

/** Main-process: tear down. Restores original shell.openExternal. */
export function uninstallShellStubInMain(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  electron: any,
): { uninstalled: boolean } {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  const slot = g.__electromcp_shell_external__;
  if (!slot || !slot.installed) return { uninstalled: false };
  try {
    electron.shell.openExternal = slot.original;
  } catch {
    Object.defineProperty(electron.shell, 'openExternal', {
      value: slot.original,
      writable: true,
      configurable: true,
      enumerable: true,
    });
  }
  slot.installed = false;
  return { uninstalled: true };
}

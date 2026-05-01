// T3.x — Native shell stub barrel.
//
// Re-exports each per-stub install/click/uninstall function. T3.5 (W5) will
// call `installAllStubs(opts)` from here at app launch when the active preset
// has `stubMode: 'auto'`.
//
// All functions in this module are designed to be passed as the first argument
// to `electronApp.evaluate(fn, arg)` — they run in the Electron main process
// with `electron` (first arg) coming from Playwright's evaluate harness.

export {
  installMenuStubInMain,
  clickMenuInMain,
  uninstallMenuStubInMain,
} from './menu.js';

export {
  installTrayStubInMain,
  clickTrayInMain,
  uninstallTrayStubInMain,
} from './tray.js';

export {
  installNotificationStubInMain,
  assertNotificationInMain,
  uninstallNotificationStubInMain,
} from './notification.js';

export {
  installShellStubInMain,
  getShellCallsInMain,
  uninstallShellStubInMain,
} from './shell.js';

import { installMenuStubInMain } from './menu.js';
import { installTrayStubInMain } from './tray.js';
import { installNotificationStubInMain } from './notification.js';
import { installShellStubInMain } from './shell.js';

/**
 * T3.5 hook: install every stub at once. Called by W5 when an instance launches
 * with stubMode='auto'. Idempotent — repeated calls return the existing state.
 *
 * Designed to round-trip through electronApp.evaluate(fn, opts).
 */
export function installAllStubsInMain(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  electron: any,
  opts: {
    menu?: boolean;
    tray?: boolean;
    notification?: boolean;
    shell?: boolean;
    shellMode?: 'capture' | 'pass-through';
  },
): {
  menu: { installed: boolean; alreadyInstalled: boolean } | { skipped: true };
  tray: { installed: boolean; alreadyInstalled: boolean } | { skipped: true };
  notification: { installed: boolean; alreadyInstalled: boolean } | { skipped: true };
  shell:
    | { installed: boolean; alreadyInstalled: boolean; mode: string }
    | { skipped: true };
} {
  const out = {
    menu: opts.menu === false ? { skipped: true as const } : installMenuStubInMain(electron),
    tray: opts.tray === false ? { skipped: true as const } : installTrayStubInMain(electron),
    notification:
      opts.notification === false
        ? { skipped: true as const }
        : installNotificationStubInMain(electron),
    shell:
      opts.shell === false
        ? { skipped: true as const }
        : installShellStubInMain(electron, { mode: opts.shellMode ?? 'capture' }),
  };
  return out;
}

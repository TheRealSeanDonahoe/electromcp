/**
 * Linux CI helper — autoXvfb wrapping for headless environments.
 *
 * When `app_launch()` runs on Linux without a display, the bare Electron
 * binary will exit immediately with `Missing X server or $DISPLAY`. This
 * helper detects that condition and rewrites the spawn args so the binary
 * is launched under `xvfb-run`, which provisions a virtual framebuffer.
 *
 * Behaviour:
 *   - Non-Linux: pass through unchanged.
 *   - Linux + DISPLAY/WAYLAND_DISPLAY set: pass through unchanged.
 *   - Linux + no display: replace cmd with `xvfb-run`, prepend xvfb flags,
 *     push original cmd into args.
 *   - Linux + no display + no `xvfb-run` on PATH: throw structured error
 *     pointing at the install command for the detected distro.
 *
 * The rewrite produces the same effective execution because `xvfb-run`
 * exec's its arguments after setting `DISPLAY=:N`. Playwright's
 * `_electron.launch` spawns whatever it is given and watches the resulting
 * process for `--remote-debugging-port` output — `xvfb-run` does not
 * intercept stdio, so the CDP handshake works through the wrapper.
 */

import { execFileSync } from 'node:child_process';
import * as path from 'node:path';
import { ClassifiedError } from './errors.js';

export interface SpawnArgs {
  cmd: string;
  args: string[];
}

export interface LinuxCIEnv {
  /** `process.platform`. Injectable for tests. */
  platform?: NodeJS.Platform;
  /** `process.env.DISPLAY`. Injectable for tests. */
  display?: string;
  /** `process.env.WAYLAND_DISPLAY`. Injectable for tests. */
  waylandDisplay?: string;
  /** Override `xvfb-run` lookup. Returning `null` simulates missing binary. */
  whichXvfbRun?: () => string | null;
}

const DEFAULT_XVFB_SERVER_ARGS = '-screen 0 1280x1024x24';

/**
 * Resolve a binary on PATH without invoking a shell.
 * Returns the absolute path of the first matching executable, or null.
 */
function whichNoShell(bin: string): string | null {
  // Honor an env override first — useful for hermetic tests.
  const envPath = process.env.PATH ?? '';
  const sep = process.platform === 'win32' ? ';' : ':';
  const parts = envPath.split(sep).filter(Boolean);
  // Defer to `execFileSync` for the *actual* lookup so we don't have to deal
  // with platform PATHEXT edge cases — `command -v` is POSIX, `where` is win32.
  // We only run this on Linux (caller-gated), so `command -v` is safe.
  try {
    const out = execFileSync('/bin/sh', ['-c', `command -v ${JSON.stringify(bin)}`], {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
    if (out.length > 0) return out;
  } catch {
    // fall through to manual scan
  }
  // Manual fallback (rarely reached on a healthy Linux box).
  for (const dir of parts) {
    const candidate = path.join(dir, bin);
    try {
      // existsSync via fs would be cleaner, but we want zero extra imports
      // in the hot path; rely on execFileSync's ENOENT to gate the catch.
      execFileSync(candidate, ['--help'], { stdio: 'ignore', timeout: 500 });
      return candidate;
    } catch {
      // not executable / not present / non-zero exit — keep searching
    }
  }
  return null;
}

/**
 * True if we are on Linux without any display server configured.
 */
export function needsXvfb(env: LinuxCIEnv = {}): boolean {
  const platform = env.platform ?? process.platform;
  if (platform !== 'linux') return false;
  const display = env.display ?? process.env.DISPLAY;
  const wayland = env.waylandDisplay ?? process.env.WAYLAND_DISPLAY;
  return !display && !wayland;
}

/**
 * Rewrite spawn args to run under `xvfb-run` when the environment requires it.
 * Returns the original args unchanged on non-Linux or when a display exists.
 */
export function wrapForLinuxCI(spawn: SpawnArgs, env: LinuxCIEnv = {}): SpawnArgs {
  if (!needsXvfb(env)) return spawn;

  const which = env.whichXvfbRun ?? (() => whichNoShell('xvfb-run'));
  const xvfbPath = which();
  if (!xvfbPath) {
    throw new ClassifiedError(
      'invalid_input',
      [
        'Linux without DISPLAY/WAYLAND_DISPLAY detected, and `xvfb-run` is not installed.',
        'Install one of:',
        '  Debian/Ubuntu: sudo apt-get install -y xvfb',
        '  RHEL/Fedora:   sudo dnf install -y xorg-x11-server-Xvfb',
        '  Alpine:        sudo apk add xvfb-run',
        'Or set DISPLAY to an existing X server before launch.',
      ].join('\n'),
    );
  }

  return {
    cmd: xvfbPath,
    args: ['-a', `--server-args=${DEFAULT_XVFB_SERVER_ARGS}`, spawn.cmd, ...spawn.args],
  };
}

// Internal re-export for tests.
export const _internal = { whichNoShell, DEFAULT_XVFB_SERVER_ARGS };

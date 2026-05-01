/**
 * Ubuntu 24.04+ AppArmor handling.
 *
 * Ubuntu 24.04 ships with an AppArmor policy that blocks unprivileged user
 * namespaces by default. Electron 20+ relies on the Chromium sandbox, which
 * uses unprivileged user namespaces to drop privileges in the renderer.
 * Without an AppArmor profile (or `--no-sandbox`), `electron --headless`
 * dies with: "FATAL:zygote_host_impl_linux.cc] No usable sandbox!".
 *
 * This module:
 *   1. Detects whether the host is Ubuntu 24.04+ AND restricts unprivileged
 *      user namespaces.
 *   2. Emits a structured warning describing both workarounds (profile vs.
 *      `--no-sandbox`).
 *   3. If `ELECTROMCP_AUTO_APPARMOR=1` is set, writes an AppArmor profile to
 *      `/etc/apparmor.d/electromcp-electron` and reloads the parser. Off by
 *      default — sudo prompts in CI without warning are user-hostile.
 */

import { promises as fs } from 'node:fs';
import { execFileSync } from 'node:child_process';

export interface AppArmorEnv {
  /** `process.platform`. Injectable for tests. */
  platform?: NodeJS.Platform;
  /** Override file reads. Returning `null` simulates ENOENT. */
  readFile?: (path: string) => Promise<string | null>;
  /** Override env-var lookup for the auto-install opt-in. */
  autoInstallEnabled?: boolean;
  /** Sink for the warning banner. Defaults to console.warn. */
  warn?: (msg: string) => void;
  /** Override the parser invocation (for tests). */
  runParser?: (profilePath: string) => void;
  /** Override file writes (for tests). */
  writeFile?: (path: string, contents: string) => Promise<void>;
}

const PROFILE_PATH = '/etc/apparmor.d/electromcp-electron';
const OS_RELEASE_PATH = '/etc/os-release';
const RESTRICT_KNOB = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns';

const PROFILE_BODY = `# AppArmor profile for ElectroMCP-launched Electron apps.
# Allows the unprivileged user-namespace creation that Chromium's sandbox
# requires, restricted to electron-style binaries.
abi <abi/4.0>,
include <tunables/global>

profile electromcp-electron flags=(unconfined) {
  userns,
}
`;

async function defaultReadFile(p: string): Promise<string | null> {
  try {
    return await fs.readFile(p, 'utf8');
  } catch {
    return null;
  }
}

function defaultRunParser(profilePath: string): void {
  // `apparmor_parser -r` reloads (replace) the profile. Requires sudo when not
  // already root. We surface stderr so the user can see what happened.
  execFileSync('sudo', ['apparmor_parser', '-r', profilePath], {
    stdio: 'inherit',
  });
}

async function defaultWriteFile(p: string, contents: string): Promise<void> {
  // Writing under /etc requires root — when not root, route through `sudo tee`
  // so the user still sees a single sudo prompt instead of a confusing EACCES.
  if (process.getuid && process.getuid() === 0) {
    await fs.writeFile(p, contents, { mode: 0o644 });
    return;
  }
  execFileSync('sudo', ['tee', p], { input: contents, stdio: ['pipe', 'ignore', 'inherit'] });
}

interface OsReleaseInfo {
  id?: string;
  versionId?: string;
}

function parseOsRelease(text: string): OsReleaseInfo {
  const out: OsReleaseInfo = {};
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key === 'ID') out.id = value;
    if (key === 'VERSION_ID') out.versionId = value;
  }
  return out;
}

function versionGte(a: string, b: string): boolean {
  const [aMaj = 0, aMin = 0] = a.split('.').map((n) => parseInt(n, 10) || 0);
  const [bMaj = 0, bMin = 0] = b.split('.').map((n) => parseInt(n, 10) || 0);
  if (aMaj !== bMaj) return aMaj > bMaj;
  return aMin >= bMin;
}

export interface AppArmorCheckResult {
  /** True iff Ubuntu 24.04+ AND the userns-restrict knob is set to "1". */
  restricted: boolean;
  /** Distro id from /etc/os-release (e.g. "ubuntu"). */
  distroId?: string;
  /** Version id from /etc/os-release (e.g. "24.04"). */
  versionId?: string;
  /** Raw value of the userns-restrict sysctl knob. */
  restrictValue?: string;
  /** True iff we wrote the profile and reloaded it (only when auto-install set). */
  installed: boolean;
}

/**
 * Detect Ubuntu 24.04+ AppArmor user-namespace restrictions and (optionally)
 * install the workaround profile.
 *
 * Pure data flow when `runParser` / `writeFile` are stubbed — safe to call
 * from tests without ever touching `/etc` or running `sudo`.
 */
export async function checkAndMaybeInstallAppArmor(
  env: AppArmorEnv = {},
): Promise<AppArmorCheckResult> {
  const platform = env.platform ?? process.platform;
  if (platform !== 'linux') {
    return { restricted: false, installed: false };
  }

  const readFile = env.readFile ?? defaultReadFile;
  const warn = env.warn ?? ((msg: string) => console.warn(msg));

  const osReleaseRaw = await readFile(OS_RELEASE_PATH);
  if (!osReleaseRaw) {
    return { restricted: false, installed: false };
  }
  const { id, versionId } = parseOsRelease(osReleaseRaw);

  // Only fire on Ubuntu 24.04+ (where the restriction was introduced).
  // Other distros may eventually adopt this; we don't speculate yet.
  const isUbuntu2404Plus =
    id === 'ubuntu' && typeof versionId === 'string' && versionGte(versionId, '24.04');
  if (!isUbuntu2404Plus) {
    return { restricted: false, installed: false, distroId: id, versionId };
  }

  const restrictRaw = (await readFile(RESTRICT_KNOB))?.trim();
  if (restrictRaw !== '1') {
    return {
      restricted: false,
      installed: false,
      distroId: id,
      versionId,
      restrictValue: restrictRaw,
    };
  }

  // We have a restricted Ubuntu 24.04+ host. Decide: warn-only or auto-install?
  const autoInstall =
    env.autoInstallEnabled ?? process.env.ELECTROMCP_AUTO_APPARMOR === '1';

  if (!autoInstall) {
    warn(
      [
        '[electromcp] Ubuntu 24.04+ detected with apparmor_restrict_unprivileged_userns=1.',
        '  The Electron/Chromium sandbox requires unprivileged user namespaces.',
        '  Workarounds (pick one):',
        `    1. Install AppArmor profile at ${PROFILE_PATH} (recommended).`,
        '       Re-run with ELECTROMCP_AUTO_APPARMOR=1 to install automatically.',
        '    2. Pass `--no-sandbox` in app_launch args (INSECURE for untrusted code).',
        '    3. echo 0 | sudo tee /proc/sys/kernel/apparmor_restrict_unprivileged_userns',
      ].join('\n'),
    );
    return {
      restricted: true,
      installed: false,
      distroId: id,
      versionId,
      restrictValue: restrictRaw,
    };
  }

  // Auto-install path
  const writeFile = env.writeFile ?? defaultWriteFile;
  const runParser = env.runParser ?? defaultRunParser;
  await writeFile(PROFILE_PATH, PROFILE_BODY);
  runParser(PROFILE_PATH);
  return {
    restricted: true,
    installed: true,
    distroId: id,
    versionId,
    restrictValue: restrictRaw,
  };
}

export const _internal = {
  parseOsRelease,
  versionGte,
  PROFILE_PATH,
  PROFILE_BODY,
  OS_RELEASE_PATH,
  RESTRICT_KNOB,
};

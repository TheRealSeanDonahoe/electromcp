/**
 * T6.5 — Baseline storage layer.
 *
 * Explicit API around `.electromcp/baselines/<platform>/<name>.png`. T6.4
 * already writes to this layout from `match.ts`; this module exposes a clean
 * surface for callers (tools, tests, future migration code) to interact with
 * baselines without re-deriving paths.
 *
 * Functions:
 *   getBaselinePath(name, platform?)    — resolve absolute path
 *   saveBaseline(name, buffer, ...)     — write a PNG buffer as baseline
 *   loadBaseline(name, platform?)       — read a baseline PNG buffer (or null)
 *   listBaselines()                     — enumerate all known baselines
 *   pruneBaselines(retentionDays?)      — delete baselines older than N days
 *   migrateBaselines(fromVersion, toVersion) — placeholder migration hook
 *
 * Conventions:
 *   - `name` must match /^[\w.\-]+$/ — no path separators, no traversal.
 *   - Default platform is `process.platform`. The string `'docker'` is
 *     reserved for v2.1 cross-platform-stable baselines (see docker.ts).
 *   - Baseline root defaults to `<cwd>/.electromcp/baselines` and may be
 *     overridden via the `root` option on every call (test-friendly).
 */

import fs from 'fs';
import path from 'path';

export interface BaselineLocation {
  name: string;
  platform: string;
  path: string;
}

export interface BaselineOptions {
  /** Override baseline root (defaults to `<cwd>/.electromcp/baselines`). */
  root?: string;
}

const VALID_NAME_RE = /^[\w.\-]+$/;
const VALID_PLATFORM_RE = /^[\w.\-]+$/;

function defaultRoot(): string {
  return path.join(process.cwd(), '.electromcp', 'baselines');
}

function assertValidName(name: string): void {
  if (!name || !VALID_NAME_RE.test(name)) {
    throw new Error(`baselines: invalid name '${name}' — must match [\\w.\\-]+`);
  }
}

function assertValidPlatform(platform: string): void {
  if (!platform || !VALID_PLATFORM_RE.test(platform)) {
    throw new Error(
      `baselines: invalid platform '${platform}' — must match [\\w.\\-]+`,
    );
  }
}

/**
 * Resolve the absolute path for a baseline. Does not check existence.
 */
export function getBaselinePath(
  name: string,
  platform: string = process.platform,
  opts: BaselineOptions = {},
): string {
  assertValidName(name);
  assertValidPlatform(platform);
  const root = opts.root ?? defaultRoot();
  return path.join(root, platform, `${name}.png`);
}

/**
 * Write a PNG buffer as the baseline for `name`. Creates parent dirs.
 * Returns the absolute path written.
 */
export function saveBaseline(
  name: string,
  buffer: Buffer,
  platform: string = process.platform,
  opts: BaselineOptions = {},
): string {
  const target = getBaselinePath(name, platform, opts);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buffer);
  return target;
}

/**
 * Read a baseline PNG buffer for `name`. Returns `null` if it doesn't exist.
 */
export function loadBaseline(
  name: string,
  platform: string = process.platform,
  opts: BaselineOptions = {},
): Buffer | null {
  const target = getBaselinePath(name, platform, opts);
  if (!fs.existsSync(target)) return null;
  return fs.readFileSync(target);
}

/**
 * Enumerate every baseline under the root. Walks `<root>/<platform>/*.png`.
 * Returns an empty array if the root doesn't exist.
 */
export function listBaselines(opts: BaselineOptions = {}): BaselineLocation[] {
  const root = opts.root ?? defaultRoot();
  if (!fs.existsSync(root)) return [];
  const out: BaselineLocation[] = [];
  for (const platform of fs.readdirSync(root)) {
    const platformDir = path.join(root, platform);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(platformDir);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;
    for (const file of fs.readdirSync(platformDir)) {
      if (!file.endsWith('.png')) continue;
      out.push({
        name: file.slice(0, -'.png'.length),
        platform,
        path: path.join(platformDir, file),
      });
    }
  }
  return out;
}

export interface PruneResult {
  deleted: BaselineLocation[];
  retained: number;
}

/**
 * Delete baselines whose mtime is older than `retentionDays`. Default 90 days.
 * Returns the list of deleted entries plus retained count.
 */
export function pruneBaselines(
  retentionDays: number = 90,
  opts: BaselineOptions = {},
): PruneResult {
  if (!Number.isFinite(retentionDays) || retentionDays < 0) {
    throw new Error(`pruneBaselines: invalid retentionDays ${retentionDays}`);
  }
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  const all = listBaselines(opts);
  const deleted: BaselineLocation[] = [];
  let retained = 0;
  for (const entry of all) {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(entry.path);
    } catch {
      continue;
    }
    if (stat.mtimeMs < cutoff) {
      try {
        fs.unlinkSync(entry.path);
        deleted.push(entry);
      } catch {
        // best-effort delete — keep going
      }
    } else {
      retained++;
    }
  }
  return { deleted, retained };
}

export interface MigrationResult {
  fromVersion: string;
  toVersion: string;
  migrated: number;
  notes: string;
}

/**
 * Migrate baselines between schema versions. v2.0 / v2.1 use the same on-disk
 * layout, so this is a structural placeholder — the no-op records the bump in
 * a `.version` marker file at the root and returns a summary. Future versions
 * (e.g. lossless format change, directory rename) will plug in here.
 */
export function migrateBaselines(
  fromVersion: string,
  toVersion: string,
  opts: BaselineOptions = {},
): MigrationResult {
  const root = opts.root ?? defaultRoot();
  fs.mkdirSync(root, { recursive: true });
  const marker = path.join(root, '.version');
  let migrated = 0;
  let notes = '';

  if (fromVersion === toVersion) {
    notes = 'no-op: fromVersion === toVersion';
  } else if (
    (fromVersion === '2.0' && toVersion === '2.1') ||
    (fromVersion === '2.1' && toVersion === '2.0')
  ) {
    // v2.0 ↔ v2.1: identical on-disk layout. Just bump the marker.
    notes = 'layout unchanged between v2.0 and v2.1; marker updated';
    migrated = listBaselines(opts).length;
  } else {
    notes = `unsupported migration ${fromVersion} → ${toVersion}; marker updated only`;
  }

  fs.writeFileSync(marker, `${toVersion}\n`, 'utf8');
  return { fromVersion, toVersion, migrated, notes };
}

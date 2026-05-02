// T7.0 — validate.ts
//
// At recipe load time the recipe knows which app version is running (from
// `app.getVersion()`). It calls `loadSelectors({ packageDir, appVersion })`
// to pick the closest matching pinned catalog file.
//
// Resolution order:
//   1. selectors.<exact>.json
//   2. selectors.<major>.<minor>.x.json
//   3. selectors.<major>.x.x.json
//   4. throw SelectorVersionMismatch with full attempt list
//
// Sunset enforcement (gemini audit follow-up, 2026-05-02): the brief calls
// for a >30-day deprecation prompt when selectors haven't been refreshed.
// We compare `catalog.capturedAt` (set by capture.ts at capture time) against
// `Date.now()` and emit a structured `staleWarning` in the LoadedSelectors
// return value, plus a console.warn unless suppressed. After >90 days the
// warning escalates to severity 'deprecated' and recipe authors should
// publish a new version with `deprecated` set in package.json. The recipe
// template surfaces both severities to callers via `recipe.selectors.staleWarning`.

import * as fs from 'node:fs';
import * as path from 'node:path';
import type { SelectorCatalog } from './capture.js';

export class SelectorVersionMismatch extends Error {
  readonly category = 'selector_version_mismatch' as const;
  readonly attemptedPaths: string[];
  readonly appVersion: string;

  constructor(appVersion: string, attemptedPaths: string[]) {
    super(
      `No selector catalog found for app version "${appVersion}". Attempted paths:\n  ` +
        attemptedPaths.join('\n  ') +
        `\n\nRun the selector capture script against this app version and commit the resulting JSON to ship support.`,
    );
    this.name = 'SelectorVersionMismatch';
    this.attemptedPaths = attemptedPaths;
    this.appVersion = appVersion;
  }
}

export type LoadSelectorsOptions = {
  /** Directory containing one or more `selectors.<version>.json` files. */
  packageDir: string;
  /** Running app version (e.g. "4.39.2"). */
  appVersion: string;
  /**
   * Days after which a catalog is considered stale. Default 30 (per brief
   * sunset criteria). Set 0 to disable the check.
   */
  staleWarningDays?: number;
  /**
   * Days after which a catalog is considered deprecated. Default 90.
   * Catalogs older than this trip the higher-severity warning.
   */
  deprecatedAfterDays?: number;
  /** Suppress the console.warn side effect. The structured warning is still returned. */
  silentStaleWarning?: boolean;
  /** Override "now" — exposed for tests. */
  now?: () => number;
};

export type StaleWarning = {
  severity: 'stale' | 'deprecated';
  ageDays: number;
  capturedAt: string;
  message: string;
};

export type LoadedSelectors = {
  catalog: SelectorCatalog;
  /** Which file was actually loaded — useful for warnings + telemetry. */
  resolvedPath: string;
  /** Which strategy matched (`exact`, `minor`, or `major`). */
  matchKind: 'exact' | 'minor' | 'major';
  /**
   * Set when the catalog's `capturedAt` exceeds the stale threshold.
   * Recipe authors / consumers should treat 'deprecated' as a hard prompt
   * to upgrade. `undefined` means the catalog is fresh.
   */
  staleWarning?: StaleWarning;
};

/**
 * Parse a SemVer-ish version string into its numeric parts.
 * Tolerates suffixes (`-beta.1`, `+build.42`); only major/minor/patch matter.
 */
function parseVersion(v: string): { major: string; minor: string; patch: string } {
  const cleaned = v.trim().split(/[\-+]/)[0];
  const [major = '0', minor = '0', patch = '0'] = cleaned.split('.');
  return { major, minor, patch };
}

export function loadSelectors(opts: LoadSelectorsOptions): LoadedSelectors {
  const { packageDir, appVersion } = opts;
  const { major, minor } = parseVersion(appVersion);

  const exactPath = path.join(packageDir, `selectors.${appVersion}.json`);
  const minorPath = path.join(packageDir, `selectors.${major}.${minor}.x.json`);
  const majorPath = path.join(packageDir, `selectors.${major}.x.x.json`);

  const attempts: Array<{ p: string; kind: LoadedSelectors['matchKind'] }> = [
    { p: exactPath, kind: 'exact' },
    { p: minorPath, kind: 'minor' },
    { p: majorPath, kind: 'major' },
  ];

  for (const { p, kind } of attempts) {
    if (fs.existsSync(p)) {
      const raw = fs.readFileSync(p, 'utf8');
      const catalog = JSON.parse(raw) as SelectorCatalog;
      const staleWarning = checkStaleness(catalog, opts);
      if (staleWarning && !opts.silentStaleWarning) {
        // eslint-disable-next-line no-console
        console.warn(`[selector-tools] ${staleWarning.message}`);
      }
      return { catalog, resolvedPath: p, matchKind: kind, staleWarning };
    }
  }

  throw new SelectorVersionMismatch(appVersion, attempts.map((a) => a.p));
}

const DEFAULT_STALE_DAYS = 30;
const DEFAULT_DEPRECATED_DAYS = 90;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function checkStaleness(
  catalog: SelectorCatalog,
  opts: LoadSelectorsOptions,
): StaleWarning | undefined {
  const staleDays = opts.staleWarningDays ?? DEFAULT_STALE_DAYS;
  if (staleDays <= 0) return undefined;
  const deprecatedDays = opts.deprecatedAfterDays ?? DEFAULT_DEPRECATED_DAYS;
  if (!catalog.capturedAt) return undefined;
  const captured = Date.parse(catalog.capturedAt);
  if (Number.isNaN(captured)) return undefined;
  const now = (opts.now ?? Date.now)();
  const ageDays = Math.floor((now - captured) / MS_PER_DAY);
  if (ageDays < staleDays) return undefined;
  const severity: StaleWarning['severity'] = ageDays >= deprecatedDays ? 'deprecated' : 'stale';
  const message =
    severity === 'deprecated'
      ? `Selector catalog for "${catalog.version}" is ${ageDays} days old (deprecated >${deprecatedDays}d). Publish an updated catalog or mark this recipe package deprecated on npm.`
      : `Selector catalog for "${catalog.version}" is ${ageDays} days old (>${staleDays}d). Run the selector regen flow described in the recipe package's CONTRIBUTING.md.`;
  return { severity, ageDays, capturedAt: catalog.capturedAt, message };
}

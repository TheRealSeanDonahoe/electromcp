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
};

export type LoadedSelectors = {
  catalog: SelectorCatalog;
  /** Which file was actually loaded — useful for warnings + telemetry. */
  resolvedPath: string;
  /** Which strategy matched (`exact`, `minor`, or `major`). */
  matchKind: 'exact' | 'minor' | 'major';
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
      return { catalog, resolvedPath: p, matchKind: kind };
    }
  }

  throw new SelectorVersionMismatch(appVersion, attempts.map((a) => a.p));
}

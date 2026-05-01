/**
 * Launch resolver — pure resolution logic for `app_launch()` zero-config.
 *
 * Resolution order:
 *   1. Explicit `appBinaryPath` arg → use as-is.
 *   2. `appEntryPoint` arg → `node_modules/.bin/electron` + [entryPoint].
 *   3. Electron Forge auto-detect → `out/<name>-<arch>/<name>{.app}/...`.
 *   4. electron-builder auto-detect → `dist/{mac,mac-arm64,win-unpacked,linux-unpacked}/...`.
 *   5. Raw-dev fallback (NEW vs WDIO) → `node_modules/.bin/electron` + [package.json#main].
 *
 * No Electron coupling. Pure filesystem + JSON inspection.
 */

import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import {
  LaunchResolutionError,
  type LaunchAttempt,
  type LaunchResolutionContext,
  suggestLaunchFix,
} from './errors.js';

export { LaunchResolutionError };

export interface ResolveOptions {
  cwd?: string;
  appBinaryPath?: string;
  appEntryPoint?: string;
}

export interface ResolveResult {
  executablePath: string;
  args: string[];
  detectedVia:
    | 'explicit-binary'
    | 'explicit-entry-point'
    | 'electron-forge'
    | 'electron-builder'
    | 'raw-dev';
}

interface PackageJson {
  name?: string;
  main?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  // electron-builder inline config
  build?: Record<string, unknown> & { productName?: string };
  // electron-forge inline config
  config?: { forge?: unknown };
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function readPackageJson(cwd: string): Promise<PackageJson | null> {
  const pkgPath = path.join(cwd, 'package.json');
  try {
    const raw = await fs.readFile(pkgPath, 'utf8');
    return JSON.parse(raw) as PackageJson;
  } catch {
    return null;
  }
}

function hasDep(pkg: PackageJson, name: string | RegExp): boolean {
  const all = {
    ...(pkg.dependencies ?? {}),
    ...(pkg.devDependencies ?? {}),
    ...(pkg.optionalDependencies ?? {}),
  };
  if (typeof name === 'string') return name in all;
  return Object.keys(all).some((k) => name.test(k));
}

function platformElectronBin(cwd: string): string {
  const binName = process.platform === 'win32' ? 'electron.cmd' : 'electron';
  return path.join(cwd, 'node_modules', '.bin', binName);
}

async function hasForgeConfig(cwd: string, pkg: PackageJson): Promise<boolean> {
  const hasForgeDep = hasDep(pkg, /^@electron-forge\//);
  if (!hasForgeDep && !(pkg.config && pkg.config.forge)) {
    // Still check for a config file — some apps add forge config without the named dep yet.
    const configFiles = ['forge.config.js', 'forge.config.ts', 'forge.config.mjs', 'forge.config.cjs'];
    for (const f of configFiles) {
      if (await pathExists(path.join(cwd, f))) return true;
    }
    return false;
  }
  if (pkg.config && pkg.config.forge) return true;
  const configFiles = ['forge.config.js', 'forge.config.ts', 'forge.config.mjs', 'forge.config.cjs'];
  for (const f of configFiles) {
    if (await pathExists(path.join(cwd, f))) return true;
  }
  return hasForgeDep;
}

async function hasBuilderConfig(cwd: string, pkg: PackageJson): Promise<boolean> {
  if (hasDep(pkg, 'electron-builder')) return true;
  if (pkg.build) return true;
  const builderConfigs = [
    'electron-builder.yml',
    'electron-builder.yaml',
    'electron-builder.json',
    'electron-builder.json5',
    'electron-builder.config.js',
    'electron-builder.config.ts',
  ];
  for (const f of builderConfigs) {
    if (await pathExists(path.join(cwd, f))) return true;
  }
  return false;
}

async function detectForge(cwd: string, pkg: PackageJson): Promise<{ candidate: string } | null> {
  if (!(await hasForgeConfig(cwd, pkg))) return null;

  const name = pkg.name ?? path.basename(cwd);
  const arch = process.arch;
  const platform = process.platform;
  const outDir = path.join(cwd, 'out', `${name}-${platform}-${arch}`);

  let candidate: string;
  if (platform === 'darwin') {
    candidate = path.join(outDir, `${name}.app`, 'Contents', 'MacOS', name);
  } else if (platform === 'win32') {
    candidate = path.join(outDir, `${name}.exe`);
  } else {
    candidate = path.join(outDir, name);
  }

  return { candidate };
}

async function detectBuilder(cwd: string, pkg: PackageJson): Promise<{ candidate: string } | null> {
  if (!(await hasBuilderConfig(cwd, pkg))) return null;

  const productName = pkg.build?.productName ?? pkg.name ?? path.basename(cwd);
  const platform = process.platform;
  const dist = path.join(cwd, 'dist');

  if (platform === 'darwin') {
    const macDirs =
      process.arch === 'arm64'
        ? ['mac-arm64', 'mac', 'mac-universal']
        : ['mac', 'mac-arm64', 'mac-universal'];
    const sub = macDirs[0];
    return {
      candidate: path.join(dist, sub, `${productName}.app`, 'Contents', 'MacOS', productName),
    };
  } else if (platform === 'win32') {
    return { candidate: path.join(dist, 'win-unpacked', `${productName}.exe`) };
  } else {
    return {
      candidate: path.join(
        dist,
        'linux-unpacked',
        productName.toLowerCase().replace(/\s+/g, '-'),
      ),
    };
  }
}

async function inspectPath(
  p: string,
  opts: { requireExec?: boolean } = {},
): Promise<{ kind: 'ok' | 'missing' | 'dir' | 'eacces' | 'noexec'; detail: string }> {
  const requireExec = opts.requireExec ?? true;
  try {
    const stat = await fs.stat(p);
    if (stat.isDirectory()) {
      return { kind: 'dir', detail: `path is a directory, expected a binary` };
    }
    // On POSIX, check executable bit only for things we expect to spawn (binaries).
    // JS entry files (main.js) only need to be readable.
    if (requireExec && process.platform !== 'win32') {
      try {
        await fs.access(p, fs.constants.X_OK);
      } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === 'EACCES' || code === 'EPERM') {
          return { kind: 'eacces', detail: `access denied (${code})` };
        }
        return { kind: 'noexec', detail: `not executable (missing +x bit)` };
      }
    } else {
      // Non-exec paths still need to be readable.
      try {
        await fs.access(p, fs.constants.R_OK);
      } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === 'EACCES' || code === 'EPERM') {
          return { kind: 'eacces', detail: `access denied (${code})` };
        }
        return { kind: 'missing', detail: `file does not exist` };
      }
    }
    return { kind: 'ok', detail: 'ok' };
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EACCES' || code === 'EPERM') {
      return { kind: 'eacces', detail: `access denied (${code})` };
    }
    return { kind: 'missing', detail: `file does not exist` };
  }
}

/**
 * Resolve the Electron executable (and its launch args) for the given working dir.
 *
 * On failure throws a `LaunchResolutionError` with structured `attempts`,
 * a tailored `suggestion`, and a `context` object describing what was detected.
 */
export async function resolveExecutablePath(opts: ResolveOptions = {}): Promise<ResolveResult> {
  const cwd = opts.cwd ?? process.cwd();
  const attempts: LaunchAttempt[] = [];

  // 1. Explicit binary path — caller's responsibility, no validation.
  if (opts.appBinaryPath) {
    return {
      executablePath: opts.appBinaryPath,
      args: [],
      detectedVia: 'explicit-binary',
    };
  }

  // 2. Explicit entry point + bundled electron
  if (opts.appEntryPoint) {
    const electronBin = platformElectronBin(cwd);
    const inspect = await inspectPath(electronBin);
    if (inspect.kind === 'ok') {
      return {
        executablePath: electronBin,
        args: [opts.appEntryPoint],
        detectedVia: 'explicit-entry-point',
      };
    }
    attempts.push({
      step: 'explicit-entry-point',
      path: electronBin,
      reason:
        inspect.kind === 'missing'
          ? 'NO_ELECTRON_BIN'
          : inspect.kind === 'eacces'
            ? 'PERMISSION_DENIED'
            : inspect.kind === 'dir'
              ? 'IS_DIRECTORY'
              : 'NOT_EXECUTABLE',
      detail: `node_modules/.bin/electron not usable: ${inspect.detail}`,
    });
  }

  // Read package.json once for all auto-detect steps
  const pkg = await readPackageJson(cwd);
  if (!pkg) {
    const pkgPath = path.join(cwd, 'package.json');
    attempts.push({
      step: 'package.json',
      path: pkgPath,
      reason: 'NO_PACKAGE_JSON',
      detail: 'no package.json at this path; cannot auto-detect any archetype',
    });
    const ctx: LaunchResolutionContext = {
      cwd,
      forgeDetected: false,
      builderDetected: false,
      packageJsonFound: false,
    };
    throw new LaunchResolutionError({
      attempts,
      suggestion: suggestLaunchFix(ctx, attempts),
      context: ctx,
    });
  }

  const forgeDetected = await hasForgeConfig(cwd, pkg);
  const builderDetected = await hasBuilderConfig(cwd, pkg);

  // 3. Electron Forge auto-detect
  if (forgeDetected) {
    const forge = await detectForge(cwd, pkg);
    if (forge) {
      const inspect = await inspectPath(forge.candidate);
      if (inspect.kind === 'ok') {
        return {
          executablePath: forge.candidate,
          args: [],
          detectedVia: 'electron-forge',
        };
      }
      attempts.push({
        step: 'electron-forge',
        path: forge.candidate,
        reason:
          inspect.kind === 'missing'
            ? 'FILE_NOT_FOUND'
            : inspect.kind === 'eacces'
              ? 'PERMISSION_DENIED'
              : inspect.kind === 'dir'
                ? 'IS_DIRECTORY'
                : 'NOT_EXECUTABLE',
        detail: `Forge build artifact ${inspect.detail}`,
      });
    }
  } else {
    attempts.push({
      step: 'electron-forge',
      reason: 'NO_FORGE_CONFIG',
      detail: 'no @electron-forge/* deps and no forge.config.{js,ts,mjs,cjs}',
    });
  }

  // 4. electron-builder auto-detect
  if (builderDetected) {
    const builder = await detectBuilder(cwd, pkg);
    if (builder) {
      const inspect = await inspectPath(builder.candidate);
      if (inspect.kind === 'ok') {
        return {
          executablePath: builder.candidate,
          args: [],
          detectedVia: 'electron-builder',
        };
      }
      attempts.push({
        step: 'electron-builder',
        path: builder.candidate,
        reason:
          inspect.kind === 'missing'
            ? 'FILE_NOT_FOUND'
            : inspect.kind === 'eacces'
              ? 'PERMISSION_DENIED'
              : inspect.kind === 'dir'
                ? 'IS_DIRECTORY'
                : 'NOT_EXECUTABLE',
        detail: `electron-builder artifact ${inspect.detail}`,
      });
    }
  } else {
    attempts.push({
      step: 'electron-builder',
      reason: 'NO_BUILDER_CONFIG',
      detail: 'no electron-builder dep, build field, or electron-builder config file',
    });
  }

  // 5. Raw dev fallback (NEW vs WDIO)
  const electronBin = platformElectronBin(cwd);
  const electronInspect = await inspectPath(electronBin);
  if (electronInspect.kind !== 'ok') {
    attempts.push({
      step: 'raw-dev',
      path: electronBin,
      reason:
        electronInspect.kind === 'missing'
          ? 'NO_ELECTRON_BIN'
          : electronInspect.kind === 'eacces'
            ? 'PERMISSION_DENIED'
            : electronInspect.kind === 'dir'
              ? 'IS_DIRECTORY'
              : 'NOT_EXECUTABLE',
      detail: `node_modules/.bin/electron not usable: ${electronInspect.detail}`,
    });
  } else {
    // Electron bin exists. Check the entry point (package.json#main or main.js fallback).
    const explicitMain = pkg.main;
    const entry = explicitMain ?? 'main.js';
    const entryAbs = path.join(cwd, entry);
    const entryInspect = await inspectPath(entryAbs, { requireExec: false });
    if (entryInspect.kind === 'ok') {
      return {
        executablePath: electronBin,
        args: [entryAbs],
        detectedVia: 'raw-dev',
      };
    }
    if (explicitMain) {
      attempts.push({
        step: 'package.json#main',
        path: entryAbs,
        reason: 'MAIN_FILE_NOT_FOUND',
        detail: `package.json#main = "${explicitMain}" but file does not exist`,
      });
    } else {
      attempts.push({
        step: 'package.json#main',
        path: entryAbs,
        reason: 'NO_PACKAGE_MAIN',
        detail: 'no "main" field in package.json and main.js does not exist',
      });
    }
  }

  const ctx: LaunchResolutionContext = {
    cwd,
    forgeDetected,
    builderDetected,
    packageJsonFound: true,
  };
  throw new LaunchResolutionError({
    attempts,
    suggestion: suggestLaunchFix(ctx, attempts),
    context: ctx,
  });
}

// Re-export for tests that want to introspect candidate paths without throwing.
export const _internal = {
  platformElectronBin,
  detectForge,
  detectBuilder,
  hasForgeConfig,
  hasBuilderConfig,
  inspectPath,
  homedir: os.homedir, // currently unused; kept available for future test helpers
};

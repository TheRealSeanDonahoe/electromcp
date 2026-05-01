/**
 * Snapshot tests for `LaunchResolutionError` — the structured failure thrown by
 * `resolveExecutablePath()` when zero-config can't find an Electron binary.
 *
 * Each test builds a tmp directory with an intentionally-broken setup, runs the
 * resolver, and snapshots the rendered error message. The point is to catch
 * regressions in *user-facing message quality*, not internal logic — if a
 * snapshot diff makes the message worse, reviewers should reject it.
 *
 * Path stability:
 *   The tmp directory absolute path is replaced with `<TMP>` and any host-arch
 *   string (`darwin-arm64` etc.) is replaced with `<PLATFORM>` before snapshotting,
 *   so snapshots are stable across machines.
 */
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { fileURLToPath } from 'node:url';

import { resolveExecutablePath, LaunchResolutionError } from '../build/launch-resolver.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function makeTmpDir(label) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), `electromcp-launchfail-${label}-`));
  return base;
}

async function writeJSON(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(data, null, 2));
}

async function writeFile(file, contents = '') {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, contents);
}

/**
 * Replace host-specific noise with stable tokens so snapshots match across machines.
 */
function normalize(message, tmpDir) {
  return message
    .split(tmpDir)
    .join('<TMP>')
    .replace(/darwin-(x64|arm64)/g, '<PLATFORM>')
    .replace(/linux-(x64|arm64)/g, '<PLATFORM>')
    .replace(/win32-(x64|arm64|ia32)/g, '<PLATFORM>')
    // path separators on win32
    .replace(/\\/g, '/');
}

async function expectLaunchFailure(cwd) {
  let err;
  try {
    await resolveExecutablePath({ cwd });
  } catch (e) {
    err = e;
  }
  expect(err).toBeInstanceOf(LaunchResolutionError);
  return err;
}

describe('LaunchResolutionError snapshots', () => {
  const created = [];
  afterAll(async () => {
    for (const d of created) {
      try { await fs.rm(d, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  });

  test('empty directory (no package.json) → NO_PACKAGE_JSON + create-package-json suggestion', async () => {
    const tmp = await makeTmpDir('empty');
    created.push(tmp);

    const err = await expectLaunchFailure(tmp);
    expect(err.category).toBe('launch_resolution_failed');
    expect(err.context.packageJsonFound).toBe(false);
    expect(err.attempts).toHaveLength(1);
    expect(err.attempts[0].reason).toBe('NO_PACKAGE_JSON');
    expect(err.suggestion.kind).toBe('create-package-json');

    expect(normalize(err.toString(), tmp)).toMatchSnapshot();
  });

  test('Forge config but no out/ build → FILE_NOT_FOUND + electron-forge make suggestion', async () => {
    const tmp = await makeTmpDir('forge');
    created.push(tmp);
    await writeJSON(path.join(tmp, 'package.json'), {
      name: 'my-forge-app',
      version: '0.0.0',
      devDependencies: { '@electron-forge/cli': '^7.0.0', electron: '^29.0.0' },
    });
    await writeFile(path.join(tmp, 'forge.config.js'), 'module.exports = { packagerConfig: {} };');
    // no out/ directory, no node_modules

    const err = await expectLaunchFailure(tmp);
    expect(err.context.forgeDetected).toBe(true);
    expect(err.context.builderDetected).toBe(false);
    expect(err.suggestion.kind).toBe('forge');
    expect(err.suggestion.command).toBe('npx electron-forge make');
    // forge attempt should be FILE_NOT_FOUND on the candidate binary
    const forgeAttempt = err.attempts.find((a) => a.step === 'electron-forge');
    expect(forgeAttempt.reason).toBe('FILE_NOT_FOUND');

    expect(normalize(err.toString(), tmp)).toMatchSnapshot();
  });

  test('electron-builder config but no dist/ build → FILE_NOT_FOUND + electron-builder build suggestion', async () => {
    const tmp = await makeTmpDir('builder');
    created.push(tmp);
    await writeJSON(path.join(tmp, 'package.json'), {
      name: 'my-builder-app',
      version: '0.0.0',
      devDependencies: { 'electron-builder': '^24.0.0', electron: '^29.0.0' },
      build: { productName: 'MyBuilderApp' },
    });
    // no dist/ directory, no node_modules

    const err = await expectLaunchFailure(tmp);
    expect(err.context.forgeDetected).toBe(false);
    expect(err.context.builderDetected).toBe(true);
    expect(err.suggestion.kind).toBe('builder');
    expect(err.suggestion.command).toBe('npx electron-builder build');
    const builderAttempt = err.attempts.find((a) => a.step === 'electron-builder');
    expect(builderAttempt.reason).toBe('FILE_NOT_FOUND');

    expect(normalize(err.toString(), tmp)).toMatchSnapshot();
  });

  test('neither forge nor builder config → install-electron + add main field suggestion', async () => {
    const tmp = await makeTmpDir('bare');
    created.push(tmp);
    await writeJSON(path.join(tmp, 'package.json'), {
      name: 'just-a-package',
      version: '0.0.0',
    });
    // no electron, no forge config, no builder config, no main field

    const err = await expectLaunchFailure(tmp);
    expect(err.context.forgeDetected).toBe(false);
    expect(err.context.builderDetected).toBe(false);
    expect(err.suggestion.kind).toBe('install-electron');
    expect(err.suggestion.command).toBe('npm install electron --save-dev');

    expect(normalize(err.toString(), tmp)).toMatchSnapshot();
  });

  test('package.json#main set but file missing → MAIN_FILE_NOT_FOUND', async () => {
    const tmp = await makeTmpDir('badmain');
    created.push(tmp);
    await writeJSON(path.join(tmp, 'package.json'), {
      name: 'bad-main-app',
      version: '0.0.0',
      main: 'src/does-not-exist.js',
      devDependencies: { electron: '^29.0.0' },
    });
    // Fake the electron bin so we get past the NO_ELECTRON_BIN attempt and surface
    // MAIN_FILE_NOT_FOUND. We write a real executable shim so inspectPath is happy
    // on the host platform.
    const binDir = path.join(tmp, 'node_modules', '.bin');
    await fs.mkdir(binDir, { recursive: true });
    const binName = process.platform === 'win32' ? 'electron.cmd' : 'electron';
    const binPath = path.join(binDir, binName);
    await fs.writeFile(binPath, '#!/bin/sh\nexit 0\n');
    if (process.platform !== 'win32') {
      await fs.chmod(binPath, 0o755);
    }

    const err = await expectLaunchFailure(tmp);
    expect(err.context.packageJsonFound).toBe(true);
    const mainAttempt = err.attempts.find((a) => a.step === 'package.json#main');
    expect(mainAttempt).toBeDefined();
    expect(mainAttempt.reason).toBe('MAIN_FILE_NOT_FOUND');
    expect(err.suggestion.kind).toBe('fix-main');

    expect(normalize(err.toString(), tmp)).toMatchSnapshot();
  });

  test('Forge 6 config but no out/ build → FILE_NOT_FOUND + electron-forge make suggestion', async () => {
    const tmp = await makeTmpDir('forge6');
    created.push(tmp);
    await writeJSON(path.join(tmp, 'package.json'), {
      name: 'my-forge6-app',
      version: '0.0.0',
      devDependencies: { '@electron-forge/cli': '^6.4.2', electron: '^25.0.0' },
    });
    await writeFile(path.join(tmp, 'forge.config.js'), 'module.exports = { packagerConfig: {} };');
    // no out/ directory, no node_modules

    const err = await expectLaunchFailure(tmp);
    expect(err.context.forgeDetected).toBe(true);
    expect(err.context.builderDetected).toBe(false);
    expect(err.suggestion.kind).toBe('forge');
    expect(err.suggestion.command).toBe('npx electron-forge make');
    // Both Forge 7 and Forge 6 layouts should record FILE_NOT_FOUND attempts.
    const forge7Attempt = err.attempts.find((a) => a.step === 'electron-forge');
    expect(forge7Attempt.reason).toBe('FILE_NOT_FOUND');
    const forge6Attempt = err.attempts.find((a) => a.step === 'electron-forge-6');
    expect(forge6Attempt).toBeDefined();
    expect(forge6Attempt.reason).toBe('FILE_NOT_FOUND');

    expect(normalize(err.toString(), tmp)).toMatchSnapshot();
  });

  test('electron-vite config but no out/ build → FILE_NOT_FOUND + electron-vite build suggestion', async () => {
    const tmp = await makeTmpDir('vite');
    created.push(tmp);
    await writeJSON(path.join(tmp, 'package.json'), {
      name: 'my-vite-app',
      version: '0.0.0',
      devDependencies: { 'electron-vite': '^2.0.0', electron: '^29.0.0' },
    });
    await writeFile(path.join(tmp, 'electron.vite.config.js'), 'module.exports = {};');
    // no out/ directory, no node_modules

    const err = await expectLaunchFailure(tmp);
    expect(err.context.forgeDetected).toBe(false);
    expect(err.context.builderDetected).toBe(false);
    expect(err.context.viteDetected).toBe(true);
    expect(err.suggestion.kind).toBe('vite');
    expect(err.suggestion.command).toBe('npx electron-vite build');
    const viteAttempt = err.attempts.find((a) => a.step === 'electron-vite');
    expect(viteAttempt).toBeDefined();
    expect(viteAttempt.reason).toBe('FILE_NOT_FOUND');

    expect(normalize(err.toString(), tmp)).toMatchSnapshot();
  });

  test('Quasar config but no dist/ build → FILE_NOT_FOUND + quasar build suggestion', async () => {
    const tmp = await makeTmpDir('quasar');
    created.push(tmp);
    await writeJSON(path.join(tmp, 'package.json'), {
      name: 'my-quasar-app',
      version: '0.0.0',
      productName: 'MyQuasarApp',
      devDependencies: { '@quasar/app-vite': '^1.7.0', electron: '^29.0.0' },
    });
    await writeFile(
      path.join(tmp, 'quasar.config.js'),
      'module.exports = function () { return { electron: {} }; };',
    );
    // no dist/ directory, no node_modules

    const err = await expectLaunchFailure(tmp);
    expect(err.context.forgeDetected).toBe(false);
    expect(err.context.builderDetected).toBe(false);
    expect(err.context.quasarDetected).toBe(true);
    expect(err.suggestion.kind).toBe('quasar');
    expect(err.suggestion.command).toBe('npx quasar build -m electron');
    const quasarAttempt = err.attempts.find((a) => a.step === 'quasar');
    expect(quasarAttempt).toBeDefined();
    expect(quasarAttempt.reason).toBe('FILE_NOT_FOUND');

    expect(normalize(err.toString(), tmp)).toMatchSnapshot();
  });
});

describe('LaunchResolutionError shape', () => {
  test('extends ClassifiedError and exposes structured fields', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'electromcp-shape-'));
    try {
      let err;
      try { await resolveExecutablePath({ cwd: tmp }); } catch (e) { err = e; }
      expect(err).toBeInstanceOf(LaunchResolutionError);
      expect(err.category).toBe('launch_resolution_failed');
      expect(typeof err.hint).toBe('string');
      expect(Array.isArray(err.attempts)).toBe(true);
      expect(err.suggestion).toMatchObject({
        kind: expect.any(String),
        command: expect.any(String),
        explanation: expect.any(String),
      });
      expect(err.context).toMatchObject({
        cwd: expect.any(String),
        forgeDetected: expect.any(Boolean),
        builderDetected: expect.any(Boolean),
        packageJsonFound: expect.any(Boolean),
      });
      // toJSON is serializable and does NOT include a stack trace.
      const json = err.toJSON();
      expect(json).not.toHaveProperty('stack');
      expect(JSON.stringify(json)).toEqual(expect.any(String));
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});

/**
 * T0.2 — Three archetype test fixtures.
 *
 * Verifies that the launch-resolver (T0.1) auto-detects each archetype
 * (raw dev / Electron Forge / electron-builder) using only filesystem
 * + package.json inspection. No actual Electron launches here — these
 * tests assert the resolver returns the expected executable path.
 */

import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveExecutablePath } from '../build/launch-resolver.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FIXTURES = path.join(__dirname, 'fixtures');

function platformBinName() {
  return process.platform === 'win32' ? 'electron.cmd' : 'electron';
}

describe('archetype resolution', () => {
  test('raw-dev archetype resolves via package.json#main fallback', async () => {
    const cwd = path.join(FIXTURES, 'raw-dev');
    const result = await resolveExecutablePath({ cwd });

    expect(result.detectedVia).toBe('raw-dev');
    expect(result.executablePath).toBe(
      path.join(cwd, 'node_modules', '.bin', platformBinName()),
    );
    expect(result.args).toEqual([path.join(cwd, 'main.js')]);
  });

  test('forge archetype resolves via forge.config + out/ binary', async () => {
    const cwd = path.join(FIXTURES, 'forge-app');
    const result = await resolveExecutablePath({ cwd });

    expect(result.detectedVia).toBe('electron-forge');

    const arch = process.arch;
    const platform = process.platform;
    const outDir = path.join(cwd, 'out', `forge-app-${platform}-${arch}`);
    let expected;
    if (platform === 'darwin') {
      expected = path.join(outDir, 'forge-app.app', 'Contents', 'MacOS', 'forge-app');
    } else if (platform === 'win32') {
      expected = path.join(outDir, 'forge-app.exe');
    } else {
      expected = path.join(outDir, 'forge-app');
    }

    expect(result.executablePath).toBe(expected);
    expect(result.args).toEqual([]);
  });

  test('builder archetype resolves via electron-builder.yml + dist/ binary', async () => {
    const cwd = path.join(FIXTURES, 'builder-app');
    const result = await resolveExecutablePath({ cwd });

    expect(result.detectedVia).toBe('electron-builder');

    const platform = process.platform;
    let expected;
    if (platform === 'darwin') {
      const macDir = process.arch === 'arm64' ? 'mac-arm64' : 'mac';
      expected = path.join(
        cwd,
        'dist',
        macDir,
        'builder-app.app',
        'Contents',
        'MacOS',
        'builder-app',
      );
    } else if (platform === 'win32') {
      expected = path.join(cwd, 'dist', 'win-unpacked', 'builder-app.exe');
    } else {
      expected = path.join(cwd, 'dist', 'linux-unpacked', 'builder-app');
    }

    expect(result.executablePath).toBe(expected);
    expect(result.args).toEqual([]);
  });

  test('Forge 6 archetype resolves via legacy out/<name>/<platform>-<arch>/ layout', async () => {
    const cwd = path.join(FIXTURES, 'forge6-app');
    const result = await resolveExecutablePath({ cwd });

    expect(result.detectedVia).toBe('electron-forge-6');

    const arch = process.arch;
    const platform = process.platform;
    const outDir = path.join(cwd, 'out', 'forge6-app', `${platform}-${arch}`);
    let expected;
    if (platform === 'darwin') {
      expected = path.join(outDir, 'forge6-app.app', 'Contents', 'MacOS', 'forge6-app');
    } else if (platform === 'win32') {
      expected = path.join(outDir, 'forge6-app.exe');
    } else {
      expected = path.join(outDir, 'forge6-app');
    }

    expect(result.executablePath).toBe(expected);
    expect(result.args).toEqual([]);
  });

  test('electron-vite archetype resolves via out/<arch>/<productName>{.app}/...', async () => {
    const cwd = path.join(FIXTURES, 'vite-app');
    const result = await resolveExecutablePath({ cwd });

    expect(result.detectedVia).toBe('electron-vite');

    const arch = process.arch;
    const platform = process.platform;
    const outDir = path.join(cwd, 'out', arch);
    let expected;
    if (platform === 'darwin') {
      expected = path.join(outDir, 'vite-app.app', 'Contents', 'MacOS', 'vite-app');
    } else if (platform === 'win32') {
      expected = path.join(outDir, 'vite-app.exe');
    } else {
      expected = path.join(outDir, 'vite-app');
    }

    expect(result.executablePath).toBe(expected);
    expect(result.args).toEqual([]);
  });

  test('Quasar archetype resolves via dist/electron-bundle/<platform>-<arch>/...', async () => {
    const cwd = path.join(FIXTURES, 'quasar-app');
    const result = await resolveExecutablePath({ cwd });

    expect(result.detectedVia).toBe('quasar');

    const arch = process.arch;
    const platform = process.platform;
    const bundle = path.join(cwd, 'dist', 'electron-bundle', `${platform}-${arch}`);
    let expected;
    if (platform === 'darwin') {
      expected = path.join(bundle, 'quasar-app.app', 'Contents', 'MacOS', 'quasar-app');
    } else if (platform === 'win32') {
      expected = path.join(bundle, 'quasar-app.exe');
    } else {
      expected = path.join(bundle, 'quasar-app');
    }

    expect(result.executablePath).toBe(expected);
    expect(result.args).toEqual([]);
  });
});

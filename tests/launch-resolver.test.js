// T0.1 — launch-resolver unit tests
// 5 cases: explicit binary, appEntryPoint, forge, builder, raw-dev
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveExecutablePath, LaunchResolutionError } from '../build/launch-resolver.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(__dirname, 'fixtures');

describe('resolveExecutablePath', () => {
  test('case 1 — explicit appBinaryPath wins immediately', async () => {
    const result = await resolveExecutablePath({
      cwd: path.join(FIXTURES, 'raw-dev'),
      appBinaryPath: '/totally/fake/path/to/MyApp',
    });
    expect(result.detectedVia).toBe('explicit-binary');
    expect(result.executablePath).toBe('/totally/fake/path/to/MyApp');
    expect(result.args).toEqual([]);
  });

  test('case 2 — appEntryPoint uses bundled electron', async () => {
    const cwd = path.join(FIXTURES, 'raw-dev');
    const result = await resolveExecutablePath({
      cwd,
      appEntryPoint: 'main.js',
    });
    expect(result.detectedVia).toBe('explicit-entry-point');
    expect(result.executablePath).toContain(path.join('node_modules', '.bin', 'electron'));
    expect(result.args).toEqual(['main.js']);
  });

  test('case 3 — Electron Forge auto-detect resolves to out/<name>-<platform>-<arch>/...', async () => {
    // T0.2 replaced the forge-stub fixture with the full forge-app archetype fixture.
    const cwd = path.join(FIXTURES, 'forge-app');
    const result = await resolveExecutablePath({ cwd });
    expect(result.detectedVia).toBe('electron-forge');
    expect(result.args).toEqual([]);
    expect(result.executablePath).toContain(path.join('out', `forge-app-${process.platform}-${process.arch}`));
    if (process.platform === 'darwin') {
      expect(result.executablePath).toContain('forge-app.app');
      expect(result.executablePath).toContain(path.join('Contents', 'MacOS', 'forge-app'));
    } else if (process.platform === 'win32') {
      expect(result.executablePath.endsWith('forge-app.exe')).toBe(true);
    } else {
      expect(result.executablePath.endsWith('forge-app')).toBe(true);
    }
  });

  test('case 4 — electron-builder auto-detect resolves to dist/<platform-dir>/...', async () => {
    // T0.2 replaced the builder-stub fixture with the full builder-app archetype fixture.
    const cwd = path.join(FIXTURES, 'builder-app');
    const result = await resolveExecutablePath({ cwd });
    expect(result.detectedVia).toBe('electron-builder');
    expect(result.args).toEqual([]);
    expect(result.executablePath).toContain('dist');
    if (process.platform === 'darwin') {
      expect(result.executablePath).toContain('builder-app.app');
      expect(result.executablePath).toContain(path.join('Contents', 'MacOS', 'builder-app'));
    } else if (process.platform === 'win32') {
      expect(result.executablePath).toContain('win-unpacked');
    } else {
      expect(result.executablePath).toContain('linux-unpacked');
    }
  });

  test('case 5 — raw-dev fallback uses node_modules/.bin/electron + package.json#main', async () => {
    const cwd = path.join(FIXTURES, 'raw-dev');
    const result = await resolveExecutablePath({ cwd });
    expect(result.detectedVia).toBe('raw-dev');
    expect(result.executablePath).toContain(path.join('node_modules', '.bin', 'electron'));
    expect(result.args).toHaveLength(1);
    expect(result.args[0]).toBe(path.join(cwd, 'main.js'));
  });

  test('case 6 — fully empty dir throws structured LaunchResolutionError', async () => {
    const cwd = path.join(FIXTURES); // FIXTURES dir itself has no package.json
    await expect(resolveExecutablePath({ cwd })).rejects.toBeInstanceOf(LaunchResolutionError);
  });
});

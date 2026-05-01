/**
 * T1.9 — Config presets (STRICT / BALANCED / PERMISSIVE / DEV)
 *
 * Verifies:
 *   1. The pure preset table — every preset → expected settings.
 *   2. resolvePresetSettings() merges explicit overrides correctly.
 *   3. A real `connect()` with a preset persists the resolved settings on
 *      the instance so later waves (W4 stubMode, W5 T3.5) can read them.
 *   4. Defaults to 'balanced' when no preset is provided.
 *   5. Existing app_launch API still works without a preset.
 */
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  PRESETS,
  DEFAULT_PRESET,
  resolvePresetSettings,
} from '../build/presets.js';
import {
  connect,
  disconnect,
  getInstanceSettings,
  getInstancePreset,
} from '../build/connection.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures/app/main.js');

afterEach(async () => {
  try { await disconnect(); } catch { /* ignore */ }
  try { await disconnect('preset-test-1'); } catch { /* ignore */ }
  try { await disconnect('preset-test-2'); } catch { /* ignore */ }
});

describe('PRESETS table — pure resolution', () => {
  test('strict preset: production-CI defaults', () => {
    expect(PRESETS.strict).toEqual({
      stubMode: 'off',
      auditLog: true,
      allowMainEval: false,
      verbose: false,
      visionFallback: false,
    });
  });

  test('balanced preset: sensible test defaults', () => {
    expect(PRESETS.balanced).toEqual({
      stubMode: 'auto',
      auditLog: true,
      allowMainEval: false,
      verbose: false,
      visionFallback: false,
    });
  });

  test('permissive preset: trusted-dev defaults', () => {
    expect(PRESETS.permissive).toEqual({
      stubMode: 'auto',
      auditLog: false,
      allowMainEval: true,
      verbose: false,
      visionFallback: true,
    });
  });

  test('dev preset: permissive + verbose', () => {
    expect(PRESETS.dev).toEqual({
      stubMode: 'auto',
      auditLog: false,
      allowMainEval: true,
      verbose: true,
      visionFallback: true,
    });
  });

  test('default preset name is "balanced"', () => {
    expect(DEFAULT_PRESET).toBe('balanced');
  });

  test('PRESETS table contains exactly the four documented presets', () => {
    expect(Object.keys(PRESETS).sort()).toEqual(
      ['balanced', 'dev', 'permissive', 'strict'],
    );
  });
});

describe('resolvePresetSettings — explicit overrides win', () => {
  test('undefined preset falls back to balanced', () => {
    expect(resolvePresetSettings(undefined)).toEqual(PRESETS.balanced);
  });

  test('explicit override beats the preset default (single key)', () => {
    const result = resolvePresetSettings('strict', { allowMainEval: true });
    expect(result.allowMainEval).toBe(true);
    // other strict defaults intact
    expect(result.stubMode).toBe('off');
    expect(result.auditLog).toBe(true);
  });

  test('explicit override beats the preset default (multi key)', () => {
    const result = resolvePresetSettings('permissive', {
      auditLog: true,
      visionFallback: false,
      stubMode: 'on',
    });
    expect(result).toEqual({
      stubMode: 'on',
      auditLog: true,
      allowMainEval: true, // permissive default
      verbose: false,      // permissive default
      visionFallback: false,
    });
  });

  test('empty overrides object → preset defaults pass through', () => {
    expect(resolvePresetSettings('dev', {})).toEqual(PRESETS.dev);
  });

  test('false override is honoured (not treated as undefined)', () => {
    // critical: `?? base` must not coerce explicit `false` to the default
    const result = resolvePresetSettings('strict', { auditLog: false });
    expect(result.auditLog).toBe(false);
  });
});

describe('app_launch with preset — settings persisted on instance', () => {
  test('strict preset is persisted on the connection', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
      preset: 'strict',
    });
    expect(getInstancePreset()).toBe('strict');
    expect(getInstanceSettings()).toEqual(PRESETS.strict);
  });

  test('balanced preset is persisted on the connection', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
      preset: 'balanced',
    });
    expect(getInstancePreset()).toBe('balanced');
    expect(getInstanceSettings()).toEqual(PRESETS.balanced);
  });

  test('permissive preset is persisted on the connection', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
      preset: 'permissive',
    });
    expect(getInstancePreset()).toBe('permissive');
    expect(getInstanceSettings()).toEqual(PRESETS.permissive);
  });

  test('dev preset is persisted on the connection', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
      preset: 'dev',
    });
    expect(getInstancePreset()).toBe('dev');
    expect(getInstanceSettings()).toEqual(PRESETS.dev);
  });

  test('no preset → balanced default applied', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
    });
    expect(getInstancePreset()).toBe('balanced');
    expect(getInstanceSettings()).toEqual(PRESETS.balanced);
  });

  test('explicit setting overrides the preset (allowMainEval beats strict)', async () => {
    await connect({
      mode: 'launch',
      executablePath: electronBinary,
      args: [fixturePath],
      preset: 'strict',
      settings: { allowMainEval: true },
    });
    expect(getInstancePreset()).toBe('strict');
    const settings = getInstanceSettings();
    expect(settings.allowMainEval).toBe(true);   // explicit win
    expect(settings.stubMode).toBe('off');       // strict default intact
    expect(settings.auditLog).toBe(true);        // strict default intact
  });

  test('per-instance settings: two instances can hold different presets', async () => {
    await connect(
      {
        mode: 'launch',
        executablePath: electronBinary,
        args: [fixturePath],
        preset: 'strict',
      },
      'preset-test-1',
    );
    await connect(
      {
        mode: 'launch',
        executablePath: electronBinary,
        args: [fixturePath],
        preset: 'permissive',
      },
      'preset-test-2',
    );

    expect(getInstancePreset('preset-test-1')).toBe('strict');
    expect(getInstanceSettings('preset-test-1')).toEqual(PRESETS.strict);

    expect(getInstancePreset('preset-test-2')).toBe('permissive');
    expect(getInstanceSettings('preset-test-2')).toEqual(PRESETS.permissive);
  });
});

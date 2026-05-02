// T7.0 — validate tests
//
// Covers loadSelectors resolution chain (exact → minor → major → throw) plus
// the SelectorVersionMismatch payload. Pure Node fs/path; no Electron.

import { jest } from '@jest/globals';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadSelectors, SelectorVersionMismatch } from '../dist/validate.js';

function makePackageDir() {
  return mkdtempSync(join(tmpdir(), 'selector-tools-validate-'));
}

function writeCatalog(dir, name, version, extra = {}) {
  const catalog = {
    version,
    capturedAt: '2026-05-02T00:00:00.000Z',
    states: {
      home: {
        selectors: [
          {
            name: 'send_button',
            priority: 'data-qa',
            value: '[data-qa="texty_send_button"]',
            fallbackChain: [],
          },
        ],
      },
    },
    ...extra,
  };
  writeFileSync(join(dir, name), JSON.stringify(catalog, null, 2));
  return catalog;
}

describe('loadSelectors', () => {
  let dir;

  beforeEach(() => {
    dir = makePackageDir();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test('exact version match wins over range fallbacks', () => {
    writeCatalog(dir, 'selectors.4.39.0.json', '4.39.0');
    writeCatalog(dir, 'selectors.4.39.x.json', '4.39.x');
    writeCatalog(dir, 'selectors.4.x.x.json', '4.x.x');

    const result = loadSelectors({ packageDir: dir, appVersion: '4.39.0' });

    expect(result.matchKind).toBe('exact');
    expect(result.resolvedPath.endsWith('selectors.4.39.0.json')).toBe(true);
    expect(result.catalog.version).toBe('4.39.0');
    expect(result.catalog.states.home.selectors[0].priority).toBe('data-qa');
  });

  test('falls back to <major>.<minor>.x when exact missing', () => {
    writeCatalog(dir, 'selectors.4.39.x.json', '4.39.x');
    writeCatalog(dir, 'selectors.4.x.x.json', '4.x.x');

    const result = loadSelectors({ packageDir: dir, appVersion: '4.39.7' });

    expect(result.matchKind).toBe('minor');
    expect(result.resolvedPath.endsWith('selectors.4.39.x.json')).toBe(true);
  });

  test('falls back to <major>.x.x when minor missing', () => {
    writeCatalog(dir, 'selectors.4.x.x.json', '4.x.x');

    const result = loadSelectors({ packageDir: dir, appVersion: '4.50.2' });

    expect(result.matchKind).toBe('major');
  });

  test('throws SelectorVersionMismatch with all attempted paths when nothing matches', () => {
    expect(() =>
      loadSelectors({ packageDir: dir, appVersion: '5.0.0' }),
    ).toThrow(SelectorVersionMismatch);

    try {
      loadSelectors({ packageDir: dir, appVersion: '5.0.0' });
    } catch (err) {
      expect(err).toBeInstanceOf(SelectorVersionMismatch);
      expect(err.appVersion).toBe('5.0.0');
      expect(err.attemptedPaths).toHaveLength(3);
      expect(err.attemptedPaths[0]).toContain('selectors.5.0.0.json');
      expect(err.attemptedPaths[1]).toContain('selectors.5.0.x.json');
      expect(err.attemptedPaths[2]).toContain('selectors.5.x.x.json');
      expect(err.message).toContain('No selector catalog found');
      expect(err.message).toContain('5.0.0');
    }
  });

  test('tolerates SemVer suffixes (-beta, +build) when computing major/minor', () => {
    writeCatalog(dir, 'selectors.4.39.x.json', '4.39.x');
    const result = loadSelectors({ packageDir: dir, appVersion: '4.39.2-beta.1' });
    expect(result.matchKind).toBe('minor');
  });
});

describe('loadSelectors — sunset / staleWarning', () => {
  let dir;
  let warnSpy;

  beforeEach(() => {
    dir = makePackageDir();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    warnSpy.mockRestore();
  });

  function loadAt(daysOld, options = {}) {
    writeCatalog(dir, 'selectors.4.39.0.json', '4.39.0');
    const captured = Date.parse('2026-05-02T00:00:00.000Z'); // matches writeCatalog
    const now = () => captured + daysOld * 24 * 60 * 60 * 1000;
    return loadSelectors({ packageDir: dir, appVersion: '4.39.0', now, ...options });
  }

  test('fresh catalog (1 day old) returns no staleWarning, no console.warn', () => {
    const result = loadAt(1);
    expect(result.staleWarning).toBeUndefined();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  test('29 days is fresh (just under default threshold)', () => {
    const result = loadAt(29);
    expect(result.staleWarning).toBeUndefined();
  });

  test('31 days flips to severity "stale" with console.warn', () => {
    const result = loadAt(31);
    expect(result.staleWarning).toBeDefined();
    expect(result.staleWarning.severity).toBe('stale');
    expect(result.staleWarning.ageDays).toBe(31);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain('[selector-tools]');
    expect(warnSpy.mock.calls[0][0]).toContain('CONTRIBUTING.md');
  });

  test('91 days escalates to severity "deprecated"', () => {
    const result = loadAt(91);
    expect(result.staleWarning.severity).toBe('deprecated');
    expect(warnSpy.mock.calls[0][0]).toContain('deprecated');
  });

  test('silentStaleWarning suppresses console.warn but keeps the structured warning', () => {
    const result = loadAt(60, { silentStaleWarning: true });
    expect(result.staleWarning.severity).toBe('stale');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  test('staleWarningDays: 0 disables the check entirely', () => {
    const result = loadAt(365, { staleWarningDays: 0 });
    expect(result.staleWarning).toBeUndefined();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  test('custom thresholds: stale at 7d, deprecated at 14d', () => {
    const r1 = loadAt(8, { staleWarningDays: 7, deprecatedAfterDays: 14 });
    expect(r1.staleWarning.severity).toBe('stale');
    const r2 = loadAt(15, { staleWarningDays: 7, deprecatedAfterDays: 14 });
    expect(r2.staleWarning.severity).toBe('deprecated');
  });

  test('catalog with no capturedAt skips the check (no false alarms)', () => {
    writeFileSync(
      join(dir, 'selectors.4.39.0.json'),
      JSON.stringify({ version: '4.39.0', states: {} }),
    );
    const result = loadSelectors({ packageDir: dir, appVersion: '4.39.0', now: () => Date.now() });
    expect(result.staleWarning).toBeUndefined();
  });
});

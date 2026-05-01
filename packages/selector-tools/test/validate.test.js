// T7.0 — validate tests
//
// Covers loadSelectors resolution chain (exact → minor → major → throw) plus
// the SelectorVersionMismatch payload. Pure Node fs/path; no Electron.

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

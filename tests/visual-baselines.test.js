/**
 * T6.5 — Baseline storage layer tests.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  getBaselinePath,
  saveBaseline,
  loadBaseline,
  listBaselines,
  pruneBaselines,
  migrateBaselines,
} from '../build/visual/baselines.js';

function makeTempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'electromcp-baselines-'));
}

describe('baselines.ts (T6.5)', () => {
  let root;
  beforeEach(() => {
    root = makeTempRoot();
  });
  afterEach(() => {
    try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  test('getBaselinePath assembles <root>/<platform>/<name>.png', () => {
    const p = getBaselinePath('home', 'linux', { root });
    expect(p).toBe(path.join(root, 'linux', 'home.png'));
  });

  test('getBaselinePath rejects path-traversal names', () => {
    expect(() => getBaselinePath('../escape', 'linux', { root })).toThrow(/invalid name/);
  });

  test('getBaselinePath rejects bad platforms', () => {
    expect(() => getBaselinePath('home', '../etc', { root })).toThrow(/invalid platform/);
  });

  test('saveBaseline creates parent dir and writes the file', () => {
    const p = saveBaseline('home', Buffer.from('PNG-DATA'), 'darwin', { root });
    expect(p).toBe(path.join(root, 'darwin', 'home.png'));
    expect(fs.readFileSync(p, 'utf8')).toBe('PNG-DATA');
  });

  test('loadBaseline returns the buffer when present, null when absent', () => {
    expect(loadBaseline('missing', 'linux', { root })).toBeNull();
    saveBaseline('home', Buffer.from('XYZ'), 'linux', { root });
    const loaded = loadBaseline('home', 'linux', { root });
    expect(loaded).not.toBeNull();
    expect(loaded.toString('utf8')).toBe('XYZ');
  });

  test('listBaselines walks all platforms', () => {
    saveBaseline('home', Buffer.from('a'), 'linux', { root });
    saveBaseline('settings', Buffer.from('b'), 'linux', { root });
    saveBaseline('home', Buffer.from('c'), 'darwin', { root });
    // Toss a non-png file in to confirm it's ignored.
    fs.writeFileSync(path.join(root, 'linux', 'notes.txt'), 'ignore me');

    const all = listBaselines({ root });
    const ids = all.map((b) => `${b.platform}/${b.name}`).sort();
    expect(ids).toEqual(['darwin/home', 'linux/home', 'linux/settings']);
  });

  test('listBaselines returns [] when root missing', () => {
    expect(listBaselines({ root: path.join(root, 'does-not-exist') })).toEqual([]);
  });

  test('pruneBaselines deletes files older than the cutoff', () => {
    const oldPath = saveBaseline('old', Buffer.from('o'), 'linux', { root });
    const newPath = saveBaseline('new', Buffer.from('n'), 'linux', { root });
    // Backdate the "old" file by 100 days.
    const oldTime = (Date.now() - 100 * 24 * 60 * 60 * 1000) / 1000;
    fs.utimesSync(oldPath, oldTime, oldTime);

    const result = pruneBaselines(90, { root });
    expect(result.deleted.map((d) => d.name)).toEqual(['old']);
    expect(result.retained).toBe(1);
    expect(fs.existsSync(oldPath)).toBe(false);
    expect(fs.existsSync(newPath)).toBe(true);
  });

  test('pruneBaselines rejects negative retention', () => {
    expect(() => pruneBaselines(-1, { root })).toThrow(/invalid retentionDays/);
  });

  test('migrateBaselines writes a .version marker for v2.0 → v2.1', () => {
    saveBaseline('home', Buffer.from('a'), 'linux', { root });
    const result = migrateBaselines('2.0', '2.1', { root });
    expect(result.fromVersion).toBe('2.0');
    expect(result.toVersion).toBe('2.1');
    expect(result.migrated).toBe(1);
    expect(fs.readFileSync(path.join(root, '.version'), 'utf8').trim()).toBe('2.1');
  });

  test('migrateBaselines is a no-op when versions match', () => {
    const result = migrateBaselines('2.1', '2.1', { root });
    expect(result.notes).toMatch(/no-op/);
  });
});

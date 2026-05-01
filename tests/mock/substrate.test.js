// T1.1 — substrate tests. Ports the 16 quick-spike.js cases (validated in
// the W1.5 spike) into Jest, plus electron-specific edge cases.
//
// All tests run against the COMPILED build/ output (the project's standard
// pattern — see tests/launch-resolver.test.js).

import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  install,
  uninstallAll,
  _installedCount,
} from '../../build/mock/substrate.js';

const require = createRequire(import.meta.url);

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const __dirname = path.dirname(fileURLToPath(import.meta.url));

afterEach(() => {
  uninstallAll();
});

describe('substrate.install — Strategy A (direct mutation)', () => {
  test('case 1: install on plain object module', async () => {
    const fakeModule = {
      __substrateName: 'fake.dialog',
      showOpenDialog: async () => ({ canceled: true, filePaths: [], original: true }),
    };
    const r = install(fakeModule, 'showOpenDialog');
    expect(r.ok).toBe(true);
    expect(r.strategy).toBe('A');
  });

  test('case 1b: spy intercepts call when impl is set', async () => {
    const fakeModule = {
      __substrateName: 'fake.dialog',
      showOpenDialog: async () => ({ canceled: true, original: true }),
    };
    const r = install(fakeModule, 'showOpenDialog');
    expect(r.ok).toBe(true);
    // tinyspy 3.x: assignment, NOT call.
    r.spy.impl = async () => ({ canceled: false, filePaths: ['/canned'], stubbed: true });
    const result = await fakeModule.showOpenDialog({ title: 'X' });
    expect(result.stubbed).toBe(true);
  });

  test('case 1c: spy.calls captures invocation', async () => {
    const fake = { __substrateName: 'fake.dialog', fn: () => 1 };
    const r = install(fake, 'fn');
    expect(r.ok).toBe(true);
    fake.fn('arg1', 'arg2');
    expect(r.spy.calls.length).toBe(1);
    expect(r.spy.calls[0]).toEqual(['arg1', 'arg2']);
  });

  test('case 1d: restore returns original behavior', async () => {
    const fake = {
      __substrateName: 'fake.dialog',
      fn: () => 'original',
    };
    const r = install(fake, 'fn');
    r.spy.impl = () => 'stubbed';
    expect(fake.fn()).toBe('stubbed');
    r.restore();
    expect(fake.fn()).toBe('original');
  });

  test('case 2: install on Node built-in (path.join)', () => {
    const pathMod = require('node:path');
    pathMod.__substrateName = 'node.path';
    const r = install(pathMod, 'join');
    expect(r.ok).toBe(true);
    expect(r.strategy).toBe('A');
  });

  test('case 2b: spy.impl intercepts path.join', () => {
    const pathMod = require('node:path');
    pathMod.__substrateName = 'node.path';
    const r = install(pathMod, 'join');
    r.spy.impl = (...args) => 'STUBBED:' + args.join('/');
    expect(pathMod.join('a', 'b', 'c')).toBe('STUBBED:a/b/c');
  });

  test('case 2c: spy.calls captures path.join calls', () => {
    const pathMod = require('node:path');
    pathMod.__substrateName = 'node.path';
    const r = install(pathMod, 'join');
    r.spy.impl = (...args) => 'X';
    pathMod.join('a', 'b');
    expect(r.spy.calls.length).toBe(1);
    expect(r.spy.calls[0]).toEqual(['a', 'b']);
  });

  test('case 2d: restore returns original path.join', () => {
    const pathMod = require('node:path');
    pathMod.__substrateName = 'node.path';
    const r = install(pathMod, 'join');
    r.spy.impl = () => 'STUB';
    expect(pathMod.join('a', 'b')).toBe('STUB');
    r.restore();
    expect(pathMod.join('a', 'b')).toBe(path.join('a', 'b'));
  });

  test('case 3: install on class static method (Menu.setApplicationMenu analog)', () => {
    class MyMenu {
      static setApplicationMenu(menu) {
        MyMenu._current = menu;
        return 'native:set';
      }
    }
    MyMenu.__substrateName = 'fake.Menu';
    const r = install(MyMenu, 'setApplicationMenu');
    expect(r.ok).toBe(true);
    expect(r.strategy).toBe('A');
  });

  test('case 3b: static method spy intercepts', () => {
    class MyMenu {
      static setApplicationMenu(menu) {
        MyMenu._current = menu;
        return 'native:set';
      }
    }
    MyMenu.__substrateName = 'fake.Menu';
    const r = install(MyMenu, 'setApplicationMenu');
    r.spy.impl = (menu) => 'stubbed';
    expect(MyMenu.setApplicationMenu({ items: [] })).toBe('stubbed');
  });

  test('case 3c: original NOT called when stubbed', () => {
    class MyMenu {
      static setApplicationMenu(menu) {
        MyMenu._current = menu;
      }
    }
    MyMenu.__substrateName = 'fake.Menu';
    const r = install(MyMenu, 'setApplicationMenu');
    r.spy.impl = () => 'stubbed';
    MyMenu.setApplicationMenu({ items: [] });
    expect(MyMenu._current).toBeUndefined();
  });

  test('case 3d: restore returns original static method', () => {
    class MyMenu {
      static setApplicationMenu(menu) {
        return 'native:set';
      }
    }
    MyMenu.__substrateName = 'fake.Menu';
    const r = install(MyMenu, 'setApplicationMenu');
    r.spy.impl = () => 'stubbed';
    expect(MyMenu.setApplicationMenu({})).toBe('stubbed');
    r.restore();
    expect(MyMenu.setApplicationMenu({})).toBe('native:set');
  });
});

describe('substrate.install — GC pressure', () => {
  test('case 4: 1000 calls captured under GC pressure', () => {
    const fake = {
      __substrateName: 'gc-test',
      doThing: (n) => n * 2,
    };
    const r = install(fake, 'doThing');
    for (let i = 0; i < 1000; i++) {
      fake.doThing(i);
      if (i % 100 === 0 && global.gc) global.gc();
    }
    expect(r.spy.calls.length).toBe(1000);
  });
});

describe('substrate.install — Strategy B fallback', () => {
  test('case 5: defineProperty fallback on writable:false', () => {
    const locked = {};
    Object.defineProperty(locked, 'frozen', {
      value: () => 'original',
      writable: false,
      configurable: true,
      enumerable: true,
    });
    locked.__substrateName = 'locked-test';
    const r = install(locked, 'frozen');
    expect(r.ok).toBe(true);
    expect(r.strategy).toBe('B');
  });

  test('case 5b: stubbed call works under Strategy B', () => {
    const locked = {};
    Object.defineProperty(locked, 'frozen', {
      value: () => 'original',
      writable: false,
      configurable: true,
      enumerable: true,
    });
    locked.__substrateName = 'locked-test';
    const r = install(locked, 'frozen');
    r.spy.impl = () => 'stubbed';
    expect(locked.frozen()).toBe('stubbed');
  });

  test('case 5c: restore on Strategy B returns original', () => {
    const locked = {};
    Object.defineProperty(locked, 'frozen', {
      value: () => 'original',
      writable: false,
      configurable: true,
      enumerable: true,
    });
    locked.__substrateName = 'locked-test';
    const r = install(locked, 'frozen');
    r.spy.impl = () => 'stubbed';
    expect(locked.frozen()).toBe('stubbed');
    r.restore();
    expect(locked.frozen()).toBe('original');
  });
});

describe('substrate.install — failure cases', () => {
  test('non-function target returns ok:false', () => {
    const obj = { __substrateName: 'foo', val: 42 };
    const r = install(obj, 'val');
    expect(r.ok).toBe(false);
    expect(r.strategy).toBe('NONE');
    expect(r.reasonA).toMatch(/not a function/);
  });

  test('locked descriptor (writable:false + configurable:false) fails both strategies', () => {
    const fully = {};
    Object.defineProperty(fully, 'sealed', {
      value: () => 'orig',
      writable: false,
      configurable: false,
      enumerable: true,
    });
    fully.__substrateName = 'fully-locked';
    const r = install(fully, 'sealed');
    expect(r.ok).toBe(false);
    expect(r.strategy).toBe('NONE');
    expect(r.reasonA).toMatch(/locked/);
    expect(r.reasonB).toBeDefined();
  });

  test('preferDirect option skips Strategy B fallback', () => {
    const locked = {};
    Object.defineProperty(locked, 'frozen', {
      value: () => 'original',
      writable: false,
      configurable: true,
      enumerable: true,
    });
    locked.__substrateName = 'preferDirect-test';
    const r = install(locked, 'frozen', { preferDirect: true });
    expect(r.ok).toBe(false);
    // strategy is 'A' because we returned the direct failure verbatim.
    expect(r.strategy).toBe('A');
  });
});

describe('substrate.uninstallAll', () => {
  test('uninstallAll restores every tracked install', () => {
    const a = { __substrateName: 'a', fn: () => 'A' };
    const b = { __substrateName: 'b', fn: () => 'B' };
    const ra = install(a, 'fn');
    const rb = install(b, 'fn');
    ra.spy.impl = () => 'stubA';
    rb.spy.impl = () => 'stubB';
    expect(a.fn()).toBe('stubA');
    expect(b.fn()).toBe('stubB');
    expect(_installedCount()).toBe(2);
    uninstallAll();
    expect(_installedCount()).toBe(0);
    expect(a.fn()).toBe('A');
    expect(b.fn()).toBe('B');
  });
});

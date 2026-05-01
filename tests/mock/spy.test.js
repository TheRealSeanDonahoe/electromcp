// T1.1 — Vitest-spy ergonomic surface tests.
// Each public method has at least one test.

import {
  installSpy,
} from '../../build/mock/spy.js';
import {
  getMockSnapshot,
  listMocks,
  getAllMockSnapshots,
  clearAllMocks,
  resetAllMocks,
  restoreAllMocks,
  _resetRegistryForTesting,
} from '../../build/mock/registry.js';

afterEach(() => {
  restoreAllMocks();
  _resetRegistryForTesting();
});

function makeFakeDialog() {
  return {
    __substrateName: 'fake.dialog',
    showOpenDialog: async (opts) => ({ canceled: true, filePaths: [], original: true, opts }),
    showSaveDialog: async () => ({ saved: true }),
  };
}

describe('installSpy — basic install', () => {
  test('returns ok:true with VitestSpy surface', () => {
    const dialog = makeFakeDialog();
    const r = installSpy(dialog, 'showOpenDialog');
    expect(r.ok).toBe(true);
    expect(r.spy.mockName).toBe('fake.dialog.showOpenDialog');
  });

  test('returns ok:false on locked descriptor (writable+configurable both false)', () => {
    const obj = {};
    Object.defineProperty(obj, 'sealed', {
      value: () => 'x',
      writable: false,
      configurable: false,
    });
    obj.__substrateName = 'sealed-obj';
    const r = installSpy(obj, 'sealed');
    expect(r.ok).toBe(false);
    expect(r.strategy).toBe('NONE');
  });

  test('custom name option overrides default', () => {
    const dialog = makeFakeDialog();
    const r = installSpy(dialog, 'showOpenDialog', { name: 'custom.name' });
    expect(r.spy.mockName).toBe('custom.name');
  });
});

describe('VitestSpy — mockReturnValue / mockReturnValueOnce', () => {
  test('mockReturnValue persists across calls', () => {
    const obj = { __substrateName: 'x', fn: () => 'orig' };
    const { spy } = installSpy(obj, 'fn');
    spy.mockReturnValue('stub');
    expect(obj.fn()).toBe('stub');
    expect(obj.fn()).toBe('stub');
  });

  test('mockReturnValueOnce queues a single override', () => {
    const obj = { __substrateName: 'x', fn: () => 'orig' };
    const { spy } = installSpy(obj, 'fn');
    spy.mockReturnValueOnce('once');
    expect(obj.fn()).toBe('once');
    expect(obj.fn()).toBe('orig');
  });

  test('multiple Once values queue in order', () => {
    const obj = { __substrateName: 'x', fn: () => 'orig' };
    const { spy } = installSpy(obj, 'fn');
    spy.mockReturnValueOnce('a').mockReturnValueOnce('b');
    expect(obj.fn()).toBe('a');
    expect(obj.fn()).toBe('b');
    expect(obj.fn()).toBe('orig');
  });
});

describe('VitestSpy — mockResolvedValue / mockResolvedValueOnce', () => {
  test('mockResolvedValue returns a resolving Promise', async () => {
    const obj = { __substrateName: 'x', fn: async () => 'orig' };
    const { spy } = installSpy(obj, 'fn');
    spy.mockResolvedValue('resolved');
    await expect(obj.fn()).resolves.toBe('resolved');
  });

  test('mockResolvedValueOnce only fires once', async () => {
    const obj = { __substrateName: 'x', fn: async () => 'orig' };
    const { spy } = installSpy(obj, 'fn');
    spy.mockResolvedValueOnce('once');
    await expect(obj.fn()).resolves.toBe('once');
    await expect(obj.fn()).resolves.toBe('orig');
  });
});

describe('VitestSpy — mockRejectedValue / mockRejectedValueOnce', () => {
  test('mockRejectedValue rejects with the given error', async () => {
    const obj = { __substrateName: 'x', fn: async () => 'orig' };
    const { spy } = installSpy(obj, 'fn');
    spy.mockRejectedValue(new Error('boom'));
    await expect(obj.fn()).rejects.toThrow('boom');
  });

  test('mockRejectedValueOnce only fires once', async () => {
    const obj = { __substrateName: 'x', fn: async () => 'orig' };
    const { spy } = installSpy(obj, 'fn');
    spy.mockRejectedValueOnce(new Error('once'));
    await expect(obj.fn()).rejects.toThrow('once');
    await expect(obj.fn()).resolves.toBe('orig');
  });
});

describe('VitestSpy — mockImplementation / mockImplementationOnce', () => {
  test('mockImplementation receives args', () => {
    const obj = { __substrateName: 'x', fn: (a, b) => 'orig' };
    const { spy } = installSpy(obj, 'fn');
    spy.mockImplementation((a, b) => `impl(${a},${b})`);
    expect(obj.fn(1, 2)).toBe('impl(1,2)');
  });

  test('mockImplementationOnce overrides only the next call', () => {
    const obj = { __substrateName: 'x', fn: () => 'orig' };
    const { spy } = installSpy(obj, 'fn');
    spy.mockImplementationOnce(() => 'once-impl');
    expect(obj.fn()).toBe('once-impl');
    expect(obj.fn()).toBe('orig');
  });
});

describe('VitestSpy — introspection (.calls, .lastCall, .results, .invocationCallOrder)', () => {
  test('.calls captures every invocation with arg arrays', () => {
    const obj = { __substrateName: 'x', fn: (a) => a + 1 };
    const { spy } = installSpy(obj, 'fn');
    obj.fn(1);
    obj.fn(2);
    obj.fn(3);
    expect(spy.calls.length).toBe(3);
    expect(spy.calls[0]).toEqual([1]);
    expect(spy.calls[2]).toEqual([3]);
  });

  test('.lastCall returns last invocation args', () => {
    const obj = { __substrateName: 'x', fn: (a) => a };
    const { spy } = installSpy(obj, 'fn');
    expect(spy.lastCall).toBeUndefined();
    obj.fn('first');
    obj.fn('second');
    expect(spy.lastCall).toEqual(['second']);
  });

  test('.results captures return values', () => {
    const obj = { __substrateName: 'x', fn: (a) => a * 2 };
    const { spy } = installSpy(obj, 'fn');
    spy.mockImplementation((a) => a * 10);
    obj.fn(3);
    obj.fn(5);
    expect(spy.results.length).toBe(2);
    expect(spy.results[0]).toEqual({ type: 'return', value: 30 });
    expect(spy.results[1]).toEqual({ type: 'return', value: 50 });
  });

  test('.results captures thrown errors as type:throw', () => {
    const obj = { __substrateName: 'x', fn: () => 'orig' };
    const { spy } = installSpy(obj, 'fn');
    spy.mockImplementation(() => { throw new Error('nope'); });
    expect(() => obj.fn()).toThrow('nope');
    expect(spy.results[0].type).toBe('throw');
  });

  test('.invocationCallOrder is monotonic across spies', () => {
    const a = { __substrateName: 'a', fn: () => 1 };
    const b = { __substrateName: 'b', fn: () => 2 };
    const ra = installSpy(a, 'fn');
    const rb = installSpy(b, 'fn');
    a.fn();
    b.fn();
    a.fn();
    expect(ra.spy.invocationCallOrder.length).toBe(2);
    expect(rb.spy.invocationCallOrder.length).toBe(1);
    // Across-spy ordering: a's first < b's first < a's second.
    expect(ra.spy.invocationCallOrder[0]).toBeLessThan(rb.spy.invocationCallOrder[0]);
    expect(rb.spy.invocationCallOrder[0]).toBeLessThan(ra.spy.invocationCallOrder[1]);
  });
});

describe('VitestSpy — lifecycle (mockClear / mockReset / mockRestore)', () => {
  test('mockClear empties .calls but keeps impl', () => {
    const obj = { __substrateName: 'x', fn: () => 'orig' };
    const { spy } = installSpy(obj, 'fn');
    spy.mockReturnValue('stub');
    obj.fn();
    obj.fn();
    expect(spy.calls.length).toBe(2);
    spy.mockClear();
    expect(spy.calls.length).toBe(0);
    expect(obj.fn()).toBe('stub'); // impl preserved
  });

  test('mockReset empties .calls AND clears impl override', () => {
    const obj = { __substrateName: 'x', fn: () => 'orig' };
    const { spy } = installSpy(obj, 'fn');
    spy.mockReturnValue('stub');
    obj.fn();
    spy.mockReset();
    expect(spy.calls.length).toBe(0);
    expect(obj.fn()).toBe('orig'); // impl cleared
  });

  test('mockRestore uninstalls the spy', () => {
    const obj = { __substrateName: 'x', fn: () => 'orig' };
    const { spy } = installSpy(obj, 'fn');
    spy.mockReturnValue('stub');
    expect(obj.fn()).toBe('stub');
    spy.mockRestore();
    expect(obj.fn()).toBe('orig');
    // After restore, calls aren't tracked (the spy is gone).
    expect(listMocks()).not.toContain('x.fn');
  });
});

describe('Registry — getMockSnapshot / cross-process serialization', () => {
  test('getMockSnapshot returns JSON-safe payload', () => {
    const obj = { __substrateName: 'fake.dialog', showOpenDialog: async () => ({}) };
    installSpy(obj, 'showOpenDialog');
    obj.showOpenDialog({ title: 'Open' });
    obj.showOpenDialog({ title: 'Pick' });
    const snap = getMockSnapshot('fake.dialog.showOpenDialog');
    expect(snap).not.toBeNull();
    expect(snap.name).toBe('fake.dialog.showOpenDialog');
    expect(snap.callCount).toBe(2);
    expect(snap.calls[0][0].title).toBe('Open');
    expect(snap.lastCall[0].title).toBe('Pick');
    // Round-trip through JSON to confirm cross-process serializability.
    const roundTripped = JSON.parse(JSON.stringify(snap));
    expect(roundTripped.callCount).toBe(2);
  });

  test('getMockSnapshot returns null for unknown name', () => {
    expect(getMockSnapshot('does.not.exist')).toBeNull();
  });

  test('listMocks lists all registered spy names', () => {
    const a = { __substrateName: 'a', fn: () => 1 };
    const b = { __substrateName: 'b', fn: () => 2 };
    installSpy(a, 'fn');
    installSpy(b, 'fn');
    const names = listMocks();
    expect(names).toContain('a.fn');
    expect(names).toContain('b.fn');
  });

  test('getAllMockSnapshots returns every registered spy', () => {
    const a = { __substrateName: 'a', fn: () => 1 };
    const b = { __substrateName: 'b', fn: () => 2 };
    installSpy(a, 'fn');
    installSpy(b, 'fn');
    a.fn();
    const all = getAllMockSnapshots();
    expect(all.length).toBe(2);
  });

  test('clearAllMocks zeroes .calls on every registered spy', () => {
    const obj = { __substrateName: 'x', fn: () => 'orig' };
    const { spy } = installSpy(obj, 'fn');
    obj.fn();
    obj.fn();
    expect(spy.calls.length).toBe(2);
    clearAllMocks();
    expect(spy.calls.length).toBe(0);
  });

  test('resetAllMocks clears history and impl overrides', () => {
    const obj = { __substrateName: 'x', fn: () => 'orig' };
    const { spy } = installSpy(obj, 'fn');
    spy.mockReturnValue('stub');
    obj.fn();
    resetAllMocks();
    expect(spy.calls.length).toBe(0);
    expect(obj.fn()).toBe('orig');
  });

  test('restoreAllMocks uninstalls everything', () => {
    const obj = { __substrateName: 'x', fn: () => 'orig' };
    const { spy } = installSpy(obj, 'fn');
    spy.mockReturnValue('stub');
    expect(obj.fn()).toBe('stub');
    restoreAllMocks();
    expect(obj.fn()).toBe('orig');
    expect(listMocks()).toEqual([]);
  });
});

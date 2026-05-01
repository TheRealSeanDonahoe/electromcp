// T1.1 — Vitest-spy ergonomic adapter over the substrate.
//
// Wraps the substrate's tinyspy install with the Vitest mock surface so devs
// porting from WDIO / Vitest can use muscle-memory APIs:
//
//   spy.mockReturnValue(v)          spy.mockImplementation(fn)
//   spy.mockReturnValueOnce(v)      spy.mockImplementationOnce(fn)
//   spy.mockResolvedValue(v)        spy.mockClear()
//   spy.mockResolvedValueOnce(v)    spy.mockReset()
//   spy.mockRejectedValue(e)        spy.mockRestore()
//   spy.mockRejectedValueOnce(e)
//
//   spy.calls                        spy.results
//   spy.lastCall                     spy.invocationCallOrder
//
// IMPORTANT (tinyspy 3.x note from the spike): impl is set via assignment,
// `s.impl = fn`, NOT via `s.impl(fn)` (which is a no-op call).
//
// The "Once" variants are implemented as a queue; each call dequeues the
// next override before falling through to the persistent impl/return.

import type { SpyFn } from 'tinyspy';
import { install as installSubstrate, type InstallSuccess, type Target } from './substrate.js';
import { register as registerInRegistry, unregister as unregisterFromRegistry, type MockSnapshot } from './registry.js';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type CallRecord = unknown[];

export interface ResultRecord {
  type: 'return' | 'throw';
  value: unknown;
}

export interface VitestSpy<A extends unknown[] = unknown[], R = unknown> {
  // ---- ergonomic configuration ----
  mockReturnValue(v: R): this;
  mockReturnValueOnce(v: R): this;
  mockResolvedValue(v: Awaited<R>): this;
  mockResolvedValueOnce(v: Awaited<R>): this;
  mockRejectedValue(e: unknown): this;
  mockRejectedValueOnce(e: unknown): this;
  mockImplementation(fn: (...args: A) => R): this;
  mockImplementationOnce(fn: (...args: A) => R): this;

  // ---- lifecycle ----
  /** Clear call/result history but keep configured impl. */
  mockClear(): this;
  /** Clear history AND remove configured impl (back to original behavior). */
  mockReset(): this;
  /** Clear + remove install entirely (uninstalls from target). */
  mockRestore(): void;

  // ---- introspection ----
  readonly calls: ReadonlyArray<CallRecord>;
  readonly lastCall: CallRecord | undefined;
  readonly results: ReadonlyArray<ResultRecord>;
  readonly invocationCallOrder: ReadonlyArray<number>;

  /** Stable identifier under which this spy was registered. */
  readonly mockName: string;

  /** Snapshot a serializable view of the spy's state (for cross-process). */
  snapshot(): MockSnapshot;
}

// ---------------------------------------------------------------------------
// Global invocation-order counter (Vitest semantics).
// Tracks the order across ALL spies in the process so cross-mock ordering
// can be asserted. Persists for the lifetime of the process.
// ---------------------------------------------------------------------------

let globalInvocationCounter = 0;
function nextInvocationOrder(): number {
  globalInvocationCounter += 1;
  return globalInvocationCounter;
}

// ---------------------------------------------------------------------------
// installSpy — the public factory.
// ---------------------------------------------------------------------------

export interface InstallSpyOptions {
  /**
   * Stable name to register the spy under. Used by the MCP tool layer to look
   * up `getMockSnapshot(name)`. Defaults to `${target.__substrateName ?? 'anon'}.${prop}`.
   */
  name?: string;
}

export interface InstallSpyResult<A extends unknown[] = unknown[], R = unknown> {
  ok: true;
  spy: VitestSpy<A, R>;
  strategy: 'A' | 'B';
}

export interface InstallSpyFailure {
  ok: false;
  strategy: 'NONE' | 'A' | 'B';
  reason?: string;
  reasonA?: string;
  reasonB?: string;
}

export function installSpy<A extends unknown[] = unknown[], R = unknown>(
  target: Target,
  prop: PropertyKey,
  opts: InstallSpyOptions = {},
): InstallSpyResult<A, R> | InstallSpyFailure {
  const result = installSubstrate(target, prop);
  if (!result.ok) {
    return {
      ok: false,
      strategy: result.strategy,
      reason: 'reason' in result ? result.reason : undefined,
      reasonA: 'reasonA' in result ? result.reasonA : undefined,
      reasonB: 'reasonB' in result ? result.reasonB : undefined,
    };
  }
  const baseName = target.__substrateName ?? 'anon';
  const name = opts.name ?? `${baseName}.${String(prop)}`;
  const vitestSpy = wrapAsVitestSpy<A, R>(result, name);
  registerInRegistry(name, vitestSpy);
  return { ok: true, spy: vitestSpy, strategy: result.strategy };
}

// ---------------------------------------------------------------------------
// wrapAsVitestSpy — layers the Vitest surface over a tinyspy SpyFn.
// ---------------------------------------------------------------------------

function wrapAsVitestSpy<A extends unknown[], R>(
  install: InstallSuccess,
  name: string,
): VitestSpy<A, R> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tspy: SpyFn<any[], any> = install.spy;

  // Per-spy invocation order list, populated each time the wrapped fn fires.
  const invocationCallOrder: number[] = [];

  // Persistent impl override (set by mockReturnValue / mockImplementation).
  // null means "no override — defer to original behavior captured by tinyspy".
  let persistentImpl: ((...args: A) => R) | null = null;

  // Once queue — each entry consumed exactly once before falling through.
  type OnceEntry =
    | { kind: 'return'; value: R }
    | { kind: 'resolve'; value: Awaited<R> }
    | { kind: 'reject'; error: unknown }
    | { kind: 'impl'; fn: (...args: A) => R };
  const onceQueue: OnceEntry[] = [];

  // The unified router that tinyspy calls via its impl slot.
  // We always set tinyspy's impl to this router; routing logic decides
  // whether to consume a once-entry, a persistent override, or pass through.
  // We pull the original out of the InstallSuccess (substrate captures it
  // before wrapping; tinyspy's plain spy() doesn't expose getOriginal()).
  const original = install.original as (...args: A) => R;

  const router = function (this: unknown, ...args: A): R {
    invocationCallOrder.push(nextInvocationOrder());
    if (onceQueue.length > 0) {
      const next = onceQueue.shift()!;
      switch (next.kind) {
        case 'return':
          return next.value;
        case 'resolve':
          return Promise.resolve(next.value) as unknown as R;
        case 'reject':
          return Promise.reject(next.error) as unknown as R;
        case 'impl':
          return next.fn.apply(this, args);
      }
    }
    if (persistentImpl) {
      return persistentImpl.apply(this, args);
    }
    return original.apply(this, args);
  };

  // tinyspy 3.x: `spy.impl = fn` (assignment). NOT `spy.impl(fn)`.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (tspy as any).impl = router;

  const surface: VitestSpy<A, R> = {
    mockName: name,

    mockReturnValue(v: R): VitestSpy<A, R> {
      persistentImpl = (() => v) as (...a: A) => R;
      return surface;
    },
    mockReturnValueOnce(v: R): VitestSpy<A, R> {
      onceQueue.push({ kind: 'return', value: v });
      return surface;
    },
    mockResolvedValue(v: Awaited<R>): VitestSpy<A, R> {
      persistentImpl = (() => Promise.resolve(v)) as unknown as (...a: A) => R;
      return surface;
    },
    mockResolvedValueOnce(v: Awaited<R>): VitestSpy<A, R> {
      onceQueue.push({ kind: 'resolve', value: v });
      return surface;
    },
    mockRejectedValue(e: unknown): VitestSpy<A, R> {
      persistentImpl = (() => Promise.reject(e)) as unknown as (...a: A) => R;
      return surface;
    },
    mockRejectedValueOnce(e: unknown): VitestSpy<A, R> {
      onceQueue.push({ kind: 'reject', error: e });
      return surface;
    },
    mockImplementation(fn: (...args: A) => R): VitestSpy<A, R> {
      persistentImpl = fn;
      return surface;
    },
    mockImplementationOnce(fn: (...args: A) => R): VitestSpy<A, R> {
      onceQueue.push({ kind: 'impl', fn });
      return surface;
    },

    mockClear(): VitestSpy<A, R> {
      tspy.reset();
      invocationCallOrder.length = 0;
      return surface;
    },
    mockReset(): VitestSpy<A, R> {
      tspy.reset();
      invocationCallOrder.length = 0;
      persistentImpl = null;
      onceQueue.length = 0;
      return surface;
    },
    mockRestore(): void {
      tspy.reset();
      invocationCallOrder.length = 0;
      persistentImpl = null;
      onceQueue.length = 0;
      install.restore();
      unregisterFromRegistry(name);
    },

    get calls(): ReadonlyArray<CallRecord> {
      return tspy.calls as unknown as CallRecord[];
    },
    get lastCall(): CallRecord | undefined {
      const c = tspy.calls as unknown as CallRecord[];
      return c.length === 0 ? undefined : c[c.length - 1];
    },
    get results(): ReadonlyArray<ResultRecord> {
      // tinyspy results are tuples ['ok'|'error', value]; translate to vitest shape.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (tspy.results as unknown as Array<[string, any]>).map(([type, value]) => ({
        type: type === 'ok' ? 'return' : 'throw',
        value,
      }));
    },
    get invocationCallOrder(): ReadonlyArray<number> {
      return invocationCallOrder;
    },

    snapshot(): MockSnapshot {
      const c = tspy.calls as unknown as CallRecord[];
      return {
        name,
        calls: c.map((args) => [...args]),
        results: surface.results.map((r) => ({ ...r })),
        lastCall: c.length === 0 ? undefined : [...c[c.length - 1]],
        invocationCallOrder: [...invocationCallOrder],
        callCount: c.length,
      };
    },
  };

  return surface;
}

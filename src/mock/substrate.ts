// T1.1 — Mock substrate (the foundation tool for W4).
//
// Lifted from the validated spike at tmp/spike-substrate/substrate.js (16/16
// cases passed). This module installs a tinyspy-backed wrapper over a function
// on a plain-object module / Node built-in / class static method. Two
// strategies are tried in order:
//
//   Strategy A — direct property mutation: `target[prop] = spy(orig)`.
//                Cheapest path. Works for plain object modules, Node built-ins,
//                and class static methods.
//
//   Strategy B — defineProperty fallback. Forces the slot writable+configurable
//                before stamping the spy in. Used when Strategy A is silently
//                rejected (e.g. property has writable:false but configurable:true).
//
// If both strategies fail (locked descriptor: writable:false + configurable:false)
// the substrate returns a structured error so callers can fall back to other
// stubbing techniques.
//
// Every successful install is tracked in the local `installed` registry so
// `uninstallAll()` can restore everything in one shot. The global mock
// registry (src/mock/registry.ts) layers on top of this for named-mock lookup
// from the eventual MCP tool layer.
//
// See `.planning/spike/substrate-spike.md` for the validation report.

import { spy as tinySpy, type SpyFn } from 'tinyspy';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Internal install handle stored in the per-substrate registry. */
export interface InstallHandle {
  spy: SpyFn<any[], any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  original: (...args: any[]) => any;
  restore: () => void;
}

export type Strategy = 'A' | 'B' | 'NONE';

export interface InstallSuccess extends InstallHandle {
  ok: true;
  strategy: 'A' | 'B';
}

export interface InstallFailure {
  ok: false;
  strategy: 'NONE' | 'A' | 'B';
  reason?: string;
  reasonA?: string;
  reasonB?: string;
}

export type InstallResult = InstallSuccess | InstallFailure;

interface InstallOptions {
  /** When true, do NOT fall through to Strategy B. */
  preferDirect?: boolean;
}

/**
 * Anything we can install onto. We don't constrain the value type because
 * Node built-ins, electron module exports, and class statics all qualify.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Target = Record<PropertyKey, any> & { __substrateName?: string };

// ---------------------------------------------------------------------------
// Local registry — every successful install is tracked so uninstallAll() can
// restore in one shot. The named/queryable registry lives in registry.ts; this
// one is purely for cleanup.
// ---------------------------------------------------------------------------

const installed = new Map<string, InstallHandle>();

function keyOf(target: Target, prop: PropertyKey): string {
  const name = target.__substrateName ?? 'anon';
  return `${name}::${String(prop)}`;
}

// ---------------------------------------------------------------------------
// Strategy A — direct property mutation
// ---------------------------------------------------------------------------

function installDirect(target: Target, prop: PropertyKey): InstallResult {
  const original = target[prop];
  if (typeof original !== 'function') {
    return { ok: false, strategy: 'A', reason: `target[${String(prop)}] is not a function` };
  }
  const desc = Object.getOwnPropertyDescriptor(target, prop);
  if (desc && desc.writable === false && desc.configurable === false) {
    return { ok: false, strategy: 'A', reason: `target[${String(prop)}] descriptor is locked` };
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const s = tinySpy(original as (...args: any[]) => any);
  try {
    target[prop] = s;
  } catch (err) {
    return { ok: false, strategy: 'A', reason: `assignment threw: ${(err as Error).message}` };
  }
  // Detect silent rejection — assignment accepted but value not stored.
  if (target[prop] !== s) {
    return { ok: false, strategy: 'A', reason: 'assignment silently rejected' };
  }
  const restore = (): void => {
    try {
      target[prop] = original;
    } catch {
      Object.defineProperty(target, prop, {
        value: original,
        writable: true,
        configurable: true,
        enumerable: desc ? desc.enumerable : true,
      });
    }
  };
  return { ok: true, strategy: 'A', spy: s, original, restore };
}

// ---------------------------------------------------------------------------
// Strategy B — defineProperty rewrite
// ---------------------------------------------------------------------------

function installDefine(target: Target, prop: PropertyKey): InstallResult {
  const original = target[prop];
  if (typeof original !== 'function') {
    return { ok: false, strategy: 'B', reason: `target[${String(prop)}] is not a function` };
  }
  const desc = Object.getOwnPropertyDescriptor(target, prop) ?? {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const s = tinySpy(original as (...args: any[]) => any);
  try {
    Object.defineProperty(target, prop, {
      value: s,
      writable: true,
      configurable: true,
      enumerable: desc.enumerable !== false,
    });
  } catch (err) {
    return { ok: false, strategy: 'B', reason: `defineProperty threw: ${(err as Error).message}` };
  }
  if (target[prop] !== s) {
    return { ok: false, strategy: 'B', reason: 'defineProperty did not stick' };
  }
  const restore = (): void => {
    Object.defineProperty(target, prop, {
      value: original,
      writable: true,
      configurable: true,
      enumerable: desc.enumerable !== false,
    });
  };
  return { ok: true, strategy: 'B', spy: s, original, restore };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Install a tinyspy wrapper over `target[prop]`. Tries Strategy A first, falls
 * back to Strategy B on silent rejection. Returns a structured failure if
 * both strategies fail.
 */
export function install(target: Target, prop: PropertyKey, opts: InstallOptions = {}): InstallResult {
  const direct = installDirect(target, prop);
  if (direct.ok) {
    installed.set(keyOf(target, prop), { spy: direct.spy, original: direct.original, restore: direct.restore });
    return direct;
  }
  if (opts.preferDirect) {
    return direct;
  }
  const define = installDefine(target, prop);
  if (define.ok) {
    installed.set(keyOf(target, prop), { spy: define.spy, original: define.original, restore: define.restore });
    return define;
  }
  return {
    ok: false,
    strategy: 'NONE',
    reasonA: (direct as InstallFailure).reason,
    reasonB: (define as InstallFailure).reason,
  };
}

/** Restore every install tracked by this module's local registry. */
export function uninstallAll(): void {
  for (const handle of installed.values()) {
    try {
      handle.restore();
    } catch {
      // best-effort cleanup; swallow per-handle errors so one bad restore
      // doesn't leave the rest of the registry stranded.
    }
  }
  installed.clear();
}

/** Test-only: number of currently-tracked installs. */
export function _installedCount(): number {
  return installed.size;
}

// Direct-strategy exports for advanced callers / testing.
export { installDirect, installDefine };

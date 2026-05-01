// T1.1 — Global mock registry.
//
// Every spy installed via installSpy() registers itself here under a stable
// name (default: `${target.__substrateName ?? 'anon'}.${prop}`). The MCP tool
// layer (added in W4: T1.10, T1.11, T2.x, T3.x, T4.x) will reach into the main
// process via electronApp.evaluate() and call getMockSnapshot(name) to surface
// captured calls/results to the AI agent.
//
// Cross-process serialization: the snapshot returned by getMockSnapshot() is
// pure JSON (no class instances, no functions, no Promise wrappers) so it
// survives the structured-clone boundary of electronApp.evaluate().

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A serializable view of a spy's recorded state. */
export interface MockSnapshot {
  name: string;
  calls: unknown[][];
  results: Array<{ type: 'return' | 'throw'; value: unknown }>;
  lastCall: unknown[] | undefined;
  invocationCallOrder: number[];
  callCount: number;
}

/**
 * The minimal interface the registry needs. We avoid importing VitestSpy
 * directly to keep the dependency graph one-way (spy.ts imports registry.ts,
 * not the other way around).
 */
export interface RegisterableSpy {
  readonly mockName: string;
  snapshot(): MockSnapshot;
  mockClear(): unknown;
  mockReset(): unknown;
  mockRestore(): void;
}

// ---------------------------------------------------------------------------
// Registry storage
// ---------------------------------------------------------------------------

const registry = new Map<string, RegisterableSpy>();

/** Register a spy under `name`. Overwrites silently if name collides. */
export function register(name: string, spy: RegisterableSpy): void {
  registry.set(name, spy);
}

/** Remove a registration. No-op if name not present. */
export function unregister(name: string): void {
  registry.delete(name);
}

/** Look up a registered spy. Returns undefined if not found. */
export function getMock(name: string): RegisterableSpy | undefined {
  return registry.get(name);
}

/** Names of all currently-registered spies. */
export function listMocks(): string[] {
  return Array.from(registry.keys());
}

// ---------------------------------------------------------------------------
// Cross-process query API.
// These are the functions the MCP tool layer calls via electronApp.evaluate().
// They MUST return JSON-serializable values only.
// ---------------------------------------------------------------------------

/**
 * Snapshot a single mock by name. Returns a plain JSON-safe object suitable
 * for round-tripping through electronApp.evaluate(). Returns null if the mock
 * isn't registered.
 */
export function getMockSnapshot(name: string): MockSnapshot | null {
  const spy = registry.get(name);
  if (!spy) return null;
  return spy.snapshot();
}

/** Snapshot every registered mock. */
export function getAllMockSnapshots(): MockSnapshot[] {
  return Array.from(registry.values()).map((s) => s.snapshot());
}

// ---------------------------------------------------------------------------
// Bulk lifecycle helpers — useful for test teardown.
// ---------------------------------------------------------------------------

/** Clear call history on every registered mock. Keeps impl overrides. */
export function clearAllMocks(): void {
  for (const spy of registry.values()) {
    spy.mockClear();
  }
}

/** Reset history + impl overrides on every registered mock. */
export function resetAllMocks(): void {
  for (const spy of registry.values()) {
    spy.mockReset();
  }
}

/**
 * Restore (uninstall) every registered mock. After this call the registry is
 * empty and all targets have their original functions back.
 */
export function restoreAllMocks(): void {
  // Snapshot to avoid mutation-during-iteration when mockRestore() unregisters.
  const all = Array.from(registry.values());
  for (const spy of all) {
    spy.mockRestore();
  }
  registry.clear();
}

/** Test-only: drop the registry without restoring. */
export function _resetRegistryForTesting(): void {
  registry.clear();
}

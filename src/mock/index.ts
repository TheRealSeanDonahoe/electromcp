// T1.1 — Public surface of the mock substrate.
//
// W4 builders (T1.10, T1.11, T2.x, T3.x, T4.x) and their MCP-tool wiring
// import from this barrel. Keep the surface stable.

// ---- substrate (low-level install/uninstall on a target) ----
export {
  install,
  installDirect,
  installDefine,
  uninstallAll,
  type InstallResult,
  type InstallSuccess,
  type InstallFailure,
  type Strategy,
  type Target,
  type InstallHandle,
} from './substrate.js';

// ---- spy (Vitest-ergonomic adapter — what most callers want) ----
export {
  installSpy,
  type VitestSpy,
  type CallRecord,
  type ResultRecord,
  type InstallSpyOptions,
  type InstallSpyResult,
  type InstallSpyFailure,
} from './spy.js';

// ---- registry (named-mock lookup + cross-process snapshots) ----
export {
  getMock,
  listMocks,
  getMockSnapshot,
  getAllMockSnapshots,
  clearAllMocks,
  resetAllMocks,
  restoreAllMocks,
  type MockSnapshot,
  type RegisterableSpy,
} from './registry.js';

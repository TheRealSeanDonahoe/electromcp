// Public surface for the security module. W6 (recipe template) and W7
// (recipe tools) consume from here.

export {
  assertScope,
  loadScope,
  validateScope,
  AuthScopeError,
} from './auth-scope.js';
export type { AuthScope, AuthScopeAction, AuthScopeTargets } from './auth-scope.js';

export { redact, redactObject, luhnValid } from './pii-redact.js';
export type { RedactKind, RedactOpts } from './pii-redact.js';

export { audit, readAudit, getAuditPath } from './audit-log.js';
export type { AuditEntry, AuditWriteInput, AuditReadOpts } from './audit-log.js';

export {
  getMode,
  requireWrite,
  assertWriteAllowed,
  isWriteTool,
  ReadonlyModeError,
} from './mode.js';
export type { Mode } from './mode.js';

export { scanForTokens } from './token-leak.js';
export type { TokenLeak, TokenLeakKind } from './token-leak.js';

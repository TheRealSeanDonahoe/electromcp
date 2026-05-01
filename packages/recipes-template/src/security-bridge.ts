// Bridge to the root project's compiled security barrel.
//
// Why this file exists: the root `electromcp` package ships JS only (no
// `.d.ts`), and the version in `node_modules/electromcp` is the stale
// registry copy that pre-dates the security module. Both block a normal
// typed import. We use a relative path to the in-repo `build/security`
// dir (correct at runtime), and declare the surface manually here so
// downstream consumers in this package see real types.
//
// Runtime path math: from `packages/recipes-template/dist/security-bridge.js`
// the literal three-`..` segments resolve to `<repo>/build/security/index.js`.

// @ts-ignore — relative import resolves at runtime; types declared below.
import * as security from '../../../build/security/index.js';

export type AuthScopeTargets = {
  workspaces?: string[];
  channels?: string[];
  accounts?: string[];
};

export type AuthScope = {
  allow: AuthScopeTargets;
  deny?: AuthScopeTargets;
};

export type AuthScopeAction = {
  workspace?: string;
  channel?: string;
  account?: string;
};

export type AuditWriteInput = {
  recipe: string;
  tool: string;
  args: unknown;
  returnSummary: string;
  scope?: AuthScope;
  skipRedact?: boolean;
};

export type AuditEntry = {
  ts: string;
  recipe: string;
  tool: string;
  args: unknown;
  returnSummary: string;
  scope?: AuthScope;
};

export type RedactKind = 'email' | 'phone' | 'creditcard' | 'ssn';
export type RedactOpts = { allow?: 'all' | RedactKind[] };

interface SecurityModule {
  assertScope(input: { scope: AuthScope; action: AuthScopeAction }): void;
  audit(input: AuditWriteInput): AuditEntry;
  redact(text: string, opts?: RedactOpts): string;
  redactObject(input: unknown, opts?: RedactOpts): unknown;
  ReadonlyModeError: new (toolName: string) => Error & {
    readonly category: 'readonly_mode_violation';
    readonly toolName: string;
  };
  AuthScopeError: new (...args: unknown[]) => Error;
}

const typed = security as unknown as SecurityModule;

export const assertScope = typed.assertScope;
export const audit = typed.audit;
export const redact = typed.redact;
export const redactObject = typed.redactObject;
export const ReadonlyModeError = typed.ReadonlyModeError;
export const AuthScopeError = typed.AuthScopeError;

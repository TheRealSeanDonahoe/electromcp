// Bridge to the root project's compiled security barrel.
//
// We import via the `electromcp/security` subpath export (added to the root
// package.json `exports` map in v2.0+). This is what every recipe package
// installed from npm will resolve — fixing the relative-path blocker that
// only worked inside this monorepo.
//
// Why we still hand-declare the surface: the root `electromcp` package
// ships compiled JS without `.d.ts` files. The subpath export lets Node
// resolve the module at runtime, but TypeScript can't infer types from a
// JS-only package. The `@ts-ignore` stays for that reason — types are
// declared manually below so downstream consumers in this package see
// the real surface.
//
// Linear's analog of "workspace" is "team" — every Linear tool accepts a
// `team` arg that the tool wrapper forwards as `workspace` for assertScope.
// The shape below is identical to the bridge used by the slack/discord/
// notion recipes; per-recipe naming differences live in the tool layer.

// @ts-ignore — `electromcp` ships JS-only (no .d.ts); types declared below.
import * as security from 'electromcp/security';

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

/**
 * Result classification for an audited tool call. Mirrors the AuditOutcome
 * union exported from `electromcp/security` (kept in sync manually since
 * the upstream package ships JS-only).
 */
export type AuditOutcome =
  | 'success'
  | 'error'
  | 'rate_limited'
  | 'scope_denied'
  | 'readonly_blocked';

export type AuditWriteInput = {
  recipe: string;
  tool: string;
  args: unknown;
  returnSummary: string;
  scope?: AuthScope;
  skipRedact?: boolean;
  outcome?: AuditOutcome;
  errorCategory?: string;
};

export type AuditEntry = {
  ts: string;
  recipe: string;
  tool: string;
  args: unknown;
  returnSummary: string;
  scope?: AuthScope;
  outcome?: AuditOutcome;
  errorCategory?: string;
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
  AuthScopeError: new (...args: unknown[]) => Error & {
    readonly category: 'auth_scope_violation';
  };
}

const typed = security as unknown as SecurityModule;

export const assertScope = typed.assertScope;
export const audit = typed.audit;
export const redact = typed.redact;
export const redactObject = typed.redactObject;
export const ReadonlyModeError = typed.ReadonlyModeError;
export const AuthScopeError = typed.AuthScopeError;

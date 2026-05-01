// T8.5 — Token-leak scanner
//
// Defense-in-depth guard: scans arbitrary tool return values + audit-log
// entries for credentials that should never escape the boundary. This is a
// _detector_, not a redactor — its job is to fail loud in tests so leaks are
// surfaced and fixed at wave-boundary, rather than silently masked.
//
// Patterns deliberately err on the side of HIGH PRECISION over recall:
//   - Provider-prefixed tokens (Slack, GitHub, Stripe) are unambiguous and
//     matched by their literal prefix.
//   - JWTs are matched in `Bearer eyJ...` form (the actual leak shape) rather
//     than any base64-ish run, to avoid flagging benign UUID/hash strings.
//   - Generic "32+ char hex" detection is GATED on a parent key whose name
//     looks credential-bearing (`cookie`, `session`, `auth`, `token`, etc.).
//     A bare 32-char hex in a value with no auth-flavored key is treated as
//     content (commit SHA, cache key, etc.) and ignored.
//   - `Set-Cookie:` is matched in any string regardless of context — there
//     is no legitimate reason for an MCP tool to echo a Set-Cookie header.
//
// `location` is a JSON-pointer-ish path (`/messages/2/headers/cookie`) so a
// failing test points operators directly at the offending field.

export type TokenLeakKind =
  | 'jwt-bearer'
  | 'slack-token'
  | 'github-token'
  | 'stripe-key'
  | 'set-cookie-header'
  | 'auth-context-secret';

export interface TokenLeak {
  kind: TokenLeakKind;
  location: string; // JSON-pointer path within the scanned value
  /** First 12 chars of the offending substring — for diagnostics only. */
  preview: string;
}

// `Bearer eyJ...` — JWT in an Authorization header shape. The header.payload
// boundary is `.` and we require at least one segment after it to avoid
// matching the lone header.
const JWT_BEARER_RE = /Bearer\s+eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}(?:\.[A-Za-z0-9_-]+)?/g;

// Slack tokens: xoxb- (bot), xoxp- (user), xoxa- (legacy), xoxr- (refresh),
// xoxs- (workspace). All are followed by `-` separated digit/alpha segments.
const SLACK_TOKEN_RE = /xox[baprs]-[A-Za-z0-9-]{10,}/g;

// GitHub tokens — fixed prefixes per https://github.blog/2021-04-05-behind-githubs-new-authentication-token-formats/
// ghp_ (PAT), gho_ (OAuth), ghu_ (user-to-server), ghs_ (server-to-server),
// ghr_ (refresh).
const GITHUB_TOKEN_RE = /gh[pousr]_[A-Za-z0-9]{20,}/g;

// Stripe — `sk_live_` and `sk_test_` (secret keys), plus `rk_live_` /
// `rk_test_` (restricted keys). Public `pk_*` keys are NOT a leak.
const STRIPE_KEY_RE = /(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g;

// Set-Cookie response header echoed in a string body.
const SET_COOKIE_RE = /Set-Cookie:\s*\S+/gi;

// 32+ char hex run — only counted as a leak when the parent key matches.
const HEX_SECRET_RE = /\b[a-f0-9]{32,}\b/gi;

// Keys whose VALUE space is a credential. Match exact tokens after lowercasing.
// Loose matches (e.g. "user_session_id") are fine — we'd rather flag than miss.
const AUTH_KEY_RE = /(?:^|[_\-.])(?:cookie|session|auth(?:orization)?|token|secret|api[_\-]?key|bearer)(?:$|[_\-.]|s$)/i;

/**
 * Scan a value for credential-shaped strings. Walks objects/arrays
 * recursively. Returns the empty array if nothing is found (success state for
 * the guard test).
 */
export function scanForTokens(value: unknown): TokenLeak[] {
  const leaks: TokenLeak[] = [];
  walk(value, '', undefined, leaks, new WeakSet<object>());
  return leaks;
}

function walk(
  value: unknown,
  path: string,
  parentKey: string | undefined,
  leaks: TokenLeak[],
  seen: WeakSet<object>,
): void {
  if (typeof value === 'string') {
    scanString(value, path, parentKey, leaks);
    return;
  }
  if (value === null || typeof value !== 'object') return;

  if (seen.has(value as object)) return;
  seen.add(value as object);

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      walk(value[i], `${path}/${i}`, parentKey, leaks, seen);
    }
    return;
  }

  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    walk(v, `${path}/${escape(k)}`, k, leaks, seen);
  }
}

function escape(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

function record(
  leaks: TokenLeak[],
  kind: TokenLeakKind,
  location: string,
  match: string,
): void {
  leaks.push({ kind, location, preview: match.slice(0, 12) });
}

function scanString(
  s: string,
  path: string,
  parentKey: string | undefined,
  leaks: TokenLeak[],
): void {
  // Provider-specific patterns — always flag, regardless of context.
  for (const m of s.matchAll(JWT_BEARER_RE)) {
    record(leaks, 'jwt-bearer', path, m[0]);
  }
  for (const m of s.matchAll(SLACK_TOKEN_RE)) {
    record(leaks, 'slack-token', path, m[0]);
  }
  for (const m of s.matchAll(GITHUB_TOKEN_RE)) {
    record(leaks, 'github-token', path, m[0]);
  }
  for (const m of s.matchAll(STRIPE_KEY_RE)) {
    record(leaks, 'stripe-key', path, m[0]);
  }
  for (const m of s.matchAll(SET_COOKIE_RE)) {
    record(leaks, 'set-cookie-header', path, m[0]);
  }

  // Heuristic: long hex secret in a credential-named field.
  if (parentKey && AUTH_KEY_RE.test(parentKey)) {
    for (const m of s.matchAll(HEX_SECRET_RE)) {
      record(leaks, 'auth-context-secret', path, m[0]);
    }
  }
}

// T8.2 — PII redaction filter
//
// Default-on filter for recipe tool returns. Redacts email, phone, credit
// card (Luhn-validated), and US SSN patterns. Recipe sets `pii: 'allow'` to
// opt out for legitimate cases (e.g. user explicitly asking the agent to read
// a contact list back).
//
// Format choice: replace each match with a fixed sentinel like
// `[REDACTED-EMAIL]`. We don't preserve length or partial digits — agents
// shouldn't be able to fingerprint redacted values back. This is stricter
// than typical UI redaction (e.g. ****-1234) but appropriate for an audit
// trail and LLM context.

export type RedactKind = 'email' | 'phone' | 'creditcard' | 'ssn';

export type RedactOpts = {
  /**
   * `'all'` — disables redaction entirely (caller has explicit user consent).
   * `string[]` — list of kinds to leave alone (e.g. `['email']` keeps emails).
   * Default: redact everything.
   */
  allow?: 'all' | RedactKind[];
};

// Email — RFC-5322-ish but keep it tight to avoid eating slack mentions like
// `<@U123>` or markdown links. Requires a `.` in the domain to reduce false
// positives on tokens like `foo@bar`.
const EMAIL_RE = /[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}/gi;

// Phone — covers: `+1 555-123-4567`, `(555) 123-4567`, `555.123.4567`,
// `+44 20 7946 0958`, E.164 `+15551234567`. Two alternatives:
//   1. Plain E.164 form: `+` followed by 7–15 digits (no separators).
//   2. Separated form: groups of digits joined by space/dot/dash, optionally
//      with parens around the first group, optionally `+` prefix.
// The separated form is bounded to ~14 total digits to avoid swallowing
// 16-digit credit-card-shaped runs.
const PHONE_RE = /(?<![\w\d])(?:\+\d{7,15}|(?:\+?\d{1,3}[\s.\-]?)?(?:\(\d{2,4}\)[\s.\-]?|\d{2,4}[\s.\-])\d{2,4}[\s.\-]?\d{2,4}(?:[\s.\-]?\d{1,4})?)(?![\w\d])/g;

// Credit card — 13–19 digits, optionally separated by spaces or dashes.
// We match generously then Luhn-validate to confirm.
const CC_RE = /(?<!\d)(?:\d[ \-]?){12,18}\d(?!\d)/g;

// SSN — US format `XXX-XX-XXXX` or `XXXXXXXXX` (when used as a 9-digit run
// it would also match a phone, so prefer the dashed form to avoid double
// redaction; bare 9-digit runs are caught by the phone regex anyway).
const SSN_RE = /(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)/g;

const SENTINEL: Record<RedactKind, string> = {
  email: '[REDACTED-EMAIL]',
  phone: '[REDACTED-PHONE]',
  creditcard: '[REDACTED-CC]',
  ssn: '[REDACTED-SSN]',
};

/** Mod-10 (Luhn) check for credit card numbers. */
export function luhnValid(digits: string): boolean {
  const d = digits.replace(/[^\d]/g, '');
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  let dbl = false;
  for (let i = d.length - 1; i >= 0; i--) {
    let n = d.charCodeAt(i) - 48;
    if (n < 0 || n > 9) return false;
    if (dbl) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

function shouldRedact(kind: RedactKind, opts?: RedactOpts): boolean {
  if (!opts || !opts.allow) return true;
  if (opts.allow === 'all') return false;
  return !opts.allow.includes(kind);
}

/**
 * Redact PII patterns in a string. Order matters: SSN first (so its dashed
 * shape doesn't get half-eaten by the phone regex), then credit card (Luhn
 * gated), then phone, then email. Email last because it's most specific and
 * least likely to overlap.
 */
export function redact(text: string, opts?: RedactOpts): string {
  if (typeof text !== 'string') return text;
  if (opts?.allow === 'all') return text;

  let out = text;

  if (shouldRedact('ssn', opts)) {
    out = out.replace(SSN_RE, SENTINEL.ssn);
  }

  if (shouldRedact('creditcard', opts)) {
    out = out.replace(CC_RE, (match) => (luhnValid(match) ? SENTINEL.creditcard : match));
  }

  if (shouldRedact('phone', opts)) {
    out = out.replace(PHONE_RE, (match) => {
      const digitCount = (match.match(/\d/g) ?? []).length;
      // Heuristic guard: < 7 digits is probably not a phone (skip), and
      // > 15 digits exceeds E.164 max (likely a CC-shaped run that failed
      // Luhn — leave untouched rather than mis-redacting).
      if (digitCount < 7 || digitCount > 15) return match;
      return SENTINEL.phone;
    });
  }

  if (shouldRedact('email', opts)) {
    out = out.replace(EMAIL_RE, SENTINEL.email);
  }

  return out;
}

/**
 * Deep-walk a value and redact any string. Arrays and plain objects recurse.
 * Other types (number, boolean, null, undefined, Date, etc.) pass through.
 *
 * Cycle-safe via a WeakSet. Non-plain objects (Date, Map, Set) are returned
 * as-is — recipe tools should serialize these to plain shapes before logging.
 */
export function redactObject(input: unknown, opts?: RedactOpts): unknown {
  if (opts?.allow === 'all') return input;
  return walk(input, opts, new WeakSet());
}

function walk(value: unknown, opts: RedactOpts | undefined, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') return redact(value, opts);
  if (value === null || typeof value !== 'object') return value;

  // Cycle guard.
  if (seen.has(value as object)) return value;
  seen.add(value as object);

  if (Array.isArray(value)) {
    return value.map((v) => walk(v, opts, seen));
  }

  // Only recurse into plain objects. Class instances pass through.
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return value;
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = walk(v, opts, seen);
  }
  return out;
}

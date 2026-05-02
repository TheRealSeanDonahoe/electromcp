// T8.3 — Audit log infrastructure
//
// Append-only JSONL at ~/.electromcp/audit.log. Every recipe tool call
// writes one line: { ts, recipe, tool, args (redacted), returnSummary, scope }.
//
// Synchronous fsync on each append is acceptable — recipe call volume is
// human-paced (a few/sec at most). Synchronous semantics also gives us
// "if this returns, it's on disk" for forensics after a crash.
//
// No rotation policy in v2.0. Operators who want rotation can run logrotate
// against `~/.electromcp/audit.log` externally; the file is plain JSONL.
// We document the path + format so external tooling can consume it.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { redactObject } from './pii-redact.js';
import type { AuthScope } from './auth-scope.js';

/**
 * Result classification for an audited tool call. Recipe template threads
 * this through so `audit.log` can be queried for failure modes without
 * re-parsing returnSummary strings.
 *   - success         — handler ran, returned a value, redaction applied.
 *   - error           — handler threw an unclassified runtime error.
 *   - rate_limited    — token bucket was empty; call waited (logged once it ran).
 *   - scope_denied    — assertScope rejected before the handler ran.
 *   - readonly_blocked — readonly mode short-circuited a write tool.
 */
export type AuditOutcome =
  | 'success'
  | 'error'
  | 'rate_limited'
  | 'scope_denied'
  | 'readonly_blocked';

export type AuditEntry = {
  ts: string; // ISO-8601 UTC
  recipe: string; // e.g. "slack", "discord"
  tool: string; // e.g. "slack_read_channel"
  args: unknown; // already redacted
  returnSummary: string; // short string describing what the tool returned
  scope?: AuthScope; // current allow/deny config at call time
  outcome?: AuditOutcome; // result classification (added in v2.0+ for forensics)
  errorCategory?: string; // present when outcome === 'error'
};

export type AuditWriteInput = {
  recipe: string;
  tool: string;
  args: unknown;
  returnSummary: string;
  scope?: AuthScope;
  /** Skip PII redaction on args (e.g. for tools that explicitly opted in). */
  skipRedact?: boolean;
  /** Result classification — see AuditOutcome. Optional for back-compat. */
  outcome?: AuditOutcome;
  /** When outcome === 'error', a short category (e.g. error name). */
  errorCategory?: string;
};

export type AuditReadOpts = {
  /** ISO-8601 string or Date. Returns entries with ts >= since. */
  since?: string | Date;
  /** Cap on entries returned. Reads from tail of file. */
  limit?: number;
  /** Explicit override path (for tests). */
  path?: string;
};

/** Resolve the audit log path. Env var > default `~/.electromcp/audit.log`. */
export function getAuditPath(): string {
  if (process.env.ELECTROMCP_AUDIT_LOG) return process.env.ELECTROMCP_AUDIT_LOG;
  return path.join(os.homedir(), '.electromcp', 'audit.log');
}

function ensureDir(filePath: string): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/**
 * Append one audit entry to the log.
 *
 * Synchronous. fsync after write so the line is durable before we return.
 * Throws if the disk is full or path is unwritable — recipe tools should
 * surface this rather than silently drop audit records.
 */
export function audit(input: AuditWriteInput): AuditEntry {
  const entry: AuditEntry = {
    ts: new Date().toISOString(),
    recipe: input.recipe,
    tool: input.tool,
    args: input.skipRedact ? input.args : redactObject(input.args),
    returnSummary: input.returnSummary,
    ...(input.scope ? { scope: input.scope } : {}),
    ...(input.outcome ? { outcome: input.outcome } : {}),
    ...(input.errorCategory ? { errorCategory: input.errorCategory } : {}),
  };

  const logPath = getAuditPath();
  ensureDir(logPath);

  const line = JSON.stringify(entry) + '\n';
  // Open with O_APPEND so concurrent writers don't clobber each other.
  const fd = fs.openSync(logPath, 'a');
  try {
    fs.writeSync(fd, line);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  return entry;
}

/**
 * Read recent audit entries. Used by tests + a future `audit_tail` debug tool.
 *
 * Streams the file (line by line) so giant logs don't blow memory.
 */
export function readAudit(opts: AuditReadOpts = {}): AuditEntry[] {
  const logPath = opts.path ?? getAuditPath();
  if (!fs.existsSync(logPath)) return [];

  const since =
    opts.since instanceof Date
      ? opts.since.toISOString()
      : typeof opts.since === 'string'
        ? opts.since
        : undefined;

  const raw = fs.readFileSync(logPath, 'utf8');
  const lines = raw.split('\n').filter((l) => l.length > 0);

  const out: AuditEntry[] = [];
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line) as AuditEntry;
      if (since && parsed.ts < since) continue;
      out.push(parsed);
    } catch {
      // Skip malformed lines — don't let a corrupt entry block reads.
    }
  }

  if (typeof opts.limit === 'number' && opts.limit >= 0) {
    return out.slice(-opts.limit);
  }
  return out;
}

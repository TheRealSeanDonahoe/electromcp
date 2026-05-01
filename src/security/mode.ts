// T8.4 — Readonly-mode default
//
// Recipes ship with `mode: 'readonly'` by default. Any tool whose name
// implies a write action — `*_send_*`, `*_post_*`, `*_create_*`, `*_delete_*`,
// `*_update_*`, `*_modify_*` — throws unless mode is explicitly `'write'`.
//
// Mode is resolved from the `ELECTROMCP_MODE` env var by default. Recipes
// can also pass `mode` explicitly via `assertWriteAllowed({ mode, action })`.

export type Mode = 'readonly' | 'write';

export class ReadonlyModeError extends Error {
  readonly category = 'readonly_mode_violation' as const;
  readonly toolName: string;

  constructor(toolName: string) {
    super(
      `tool "${toolName}" is a write action but ELECTROMCP_MODE is "readonly". ` +
        `Set ELECTROMCP_MODE=write to permit, or use a read-only equivalent.`,
    );
    this.name = 'ReadonlyModeError';
    this.toolName = toolName;
  }
}

// Match write-intent tool names. Word-bounded so names like `update_url` count
// but `created_at_field` only counts if the underscore stem matches.
//
// Pattern reflects the brief: send/post/create/delete/update/modify.
const WRITE_PATTERN = /(^|_)(send|post|create|delete|update|modify)(_|$)/i;

/** True if the tool name implies a write/mutating action. */
export function isWriteTool(toolName: string): boolean {
  return WRITE_PATTERN.test(toolName);
}

/**
 * Read effective mode from environment.
 * Default: `'readonly'`. Any value other than `'write'` resolves to `'readonly'`.
 */
export function getMode(): Mode {
  const v = process.env.ELECTROMCP_MODE;
  return v === 'write' ? 'write' : 'readonly';
}

/**
 * Throws ReadonlyModeError if mode is readonly and tool name matches the
 * write pattern. Recipes call this at the start of every tool implementation.
 */
export function requireWrite(toolName: string): void {
  if (!isWriteTool(toolName)) return;
  if (getMode() === 'write') return;
  throw new ReadonlyModeError(toolName);
}

/**
 * Variant that takes an explicit mode (recipe-template-driven, not env-driven).
 *
 * `assertWriteAllowed({ mode: 'readonly', action: 'slack_send_message' })` →
 * throws.
 * `assertWriteAllowed({ mode: 'write', action: 'slack_send_message' })` →
 * passes.
 * Read-only tools always pass regardless of mode.
 */
export function assertWriteAllowed(input: { mode: Mode; action: string }): void {
  if (!isWriteTool(input.action)) return;
  if (input.mode === 'write') return;
  throw new ReadonlyModeError(input.action);
}

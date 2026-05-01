/**
 * Emits a JSON transcript of recorded MCP tool calls.
 *
 * The shape is intentionally simple so that a future `app_codegen_replay` tool
 * (out of scope for T1.5) can iterate `calls` and re-dispatch each one through
 * the live MCP server.
 */

import type { RecordedCall } from './recorder.js';

export interface McpTranscript {
  /** Marker so consumers can distinguish from arbitrary JSON. */
  format: 'electromcp/transcript';
  /** Schema version. Bump on breaking changes. */
  version: 1;
  /** ISO timestamp when recording started. */
  startedAt: string | null;
  /** Total number of recorded calls. */
  callCount: number;
  /** Ordered list of recorded calls. */
  calls: RecordedCall[];
}

export function emitMcpTranscript(
  calls: RecordedCall[],
  startedAt: string | null,
): McpTranscript {
  return {
    format: 'electromcp/transcript',
    version: 1,
    startedAt,
    callCount: calls.length,
    calls,
  };
}

import type { ToolResult } from '../types.js';
import { ClassifiedError } from '../errors.js';
import type { Telemetry } from '../telemetry.js';
import { record as recordCodegen, isRecording, summarizeResult } from '../codegen/recorder.js';

/** Tool names that must NEVER be recorded by the codegen recorder.
 *  Otherwise calling app_codegen_export while active would self-record. */
const CODEGEN_SKIP_TOOLS = new Set([
  'app_codegen_start',
  'app_codegen_stop',
  'app_codegen_export',
]);

export function jsonResult(data: unknown, isError = false): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    isError,
  };
}

export function imageResult(base64: string, mimeType = 'image/png'): ToolResult {
  return {
    content: [{ type: 'image', data: base64, mimeType }],
  };
}

export function errorResult(err: unknown): ToolResult {
  if (err instanceof ClassifiedError) {
    return jsonResult(err.toErrorPayload(), true);
  }
  if (err instanceof Error) {
    return jsonResult({ error: 'error', message: err.message }, true);
  }
  return jsonResult({ error: 'unknown', message: String(err) }, true);
}

type ToolHandler = (...args: unknown[]) => Promise<ToolResult>;

export function instrument(
  server: { tool: (name: string, description: string, schema: unknown, handler: ToolHandler) => void },
  telemetry: Telemetry,
): void {
  const original = server.tool.bind(server);

  server.tool = (name: string, description: string, schema: unknown, handler: ToolHandler) => {
    const wrapped: ToolHandler = async (...args) => {
      const start = Date.now();
      const callTimestamp = new Date().toISOString();
      try {
        const result = await handler(...args);
        const durationMs = Date.now() - start;
        telemetry.record({
          event: 'tool_call',
          tool: name,
          durationMs,
          isError: result.isError ?? false,
        });
        // Codegen recorder hook (T1.5). No-op when inactive.
        if (isRecording() && !CODEGEN_SKIP_TOOLS.has(name)) {
          recordCodegen({
            timestamp: callTimestamp,
            tool: name,
            args: extractArgs(args[0]),
            resultSummary: summarizeResult(result),
            isError: result.isError ?? false,
            durationMs,
          });
        }
        return result;
      } catch (err) {
        const durationMs = Date.now() - start;
        telemetry.record({
          event: 'tool_error',
          tool: name,
          durationMs,
          error: err instanceof Error ? err.message : String(err),
        });
        if (isRecording() && !CODEGEN_SKIP_TOOLS.has(name)) {
          recordCodegen({
            timestamp: callTimestamp,
            tool: name,
            args: extractArgs(args[0]),
            resultSummary: err instanceof Error ? err.message : String(err),
            isError: true,
            durationMs,
          });
        }
        // Surface as a structured MCP error result instead of throwing — every
        // other handler in the codebase wraps with try/catch and returns
        // errorResult(err); a raw throw here breaks that contract for any
        // handler whose own try/catch missed an exception.
        return errorResult(err);
      }
    };
    original(name, description, schema, wrapped);
  };
}

function extractArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    // Shallow clone so later mutation by handler can't corrupt the recorded value.
    return { ...(raw as Record<string, unknown>) };
  }
  return {};
}

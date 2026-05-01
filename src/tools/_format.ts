import type { ToolResult } from '../types.js';
import { ClassifiedError } from '../errors.js';
import type { Telemetry } from '../telemetry.js';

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
      try {
        const result = await handler(...args);
        telemetry.record({
          event: 'tool_call',
          tool: name,
          durationMs: Date.now() - start,
          isError: result.isError ?? false,
        });
        return result;
      } catch (err) {
        telemetry.record({
          event: 'tool_error',
          tool: name,
          durationMs: Date.now() - start,
          error: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }
    };
    original(name, description, schema, wrapped);
  };
}

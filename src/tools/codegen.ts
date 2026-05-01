import { z } from 'zod';
import {
  startRecording,
  stopRecording,
  isRecording,
  snapshot,
  getStartedAt,
  clearRecording,
} from '../codegen/recorder.js';
import { emitPlaywrightSpec } from '../codegen/playwright-emitter.js';
import { emitMcpTranscript } from '../codegen/mcp-emitter.js';
import { jsonResult, errorResult } from './_format.js';
import type { Telemetry } from '../telemetry.js';

type Server = {
  tool: (
    name: string,
    description: string,
    schema: unknown,
    handler: (args: unknown) => Promise<unknown>,
  ) => void;
};

export function registerCodegenTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'app_codegen_start',
    'Begin recording every MCP tool call (name + args + return summary) into an in-memory buffer. Use app_codegen_export to emit a Playwright spec or MCP transcript when done.',
    {
      capacity: z.number().int().positive().optional().default(1000),
    },
    async (args) => {
      const { capacity } = args as { capacity: number };
      try {
        startRecording({ capacity });
        return jsonResult({ recording: true, startedAt: getStartedAt(), capacity });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_codegen_stop',
    'Stop the codegen recorder. The buffer is retained until you call app_codegen_export or app_codegen_start again.',
    {},
    async (_args) => {
      try {
        const wasActive = isRecording();
        stopRecording();
        return jsonResult({
          recording: false,
          wasActive,
          recordedCalls: snapshot().length,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_codegen_export',
    'Export the recorded session as either a Playwright .spec.ts (format=playwright) or a replayable MCP transcript JSON (format=mcp). Defaults to playwright. Pass clear=true to also reset the buffer afterwards.',
    {
      format: z.enum(['playwright', 'mcp']).optional().default('playwright'),
      testName: z.string().optional(),
      clear: z.boolean().optional().default(false),
    },
    async (args) => {
      const { format, testName, clear } = args as {
        format: 'playwright' | 'mcp';
        testName?: string;
        clear: boolean;
      };
      try {
        const calls = snapshot();
        const startedAt = getStartedAt();

        let payload: { format: 'playwright'; spec: string; callCount: number }
          | { format: 'mcp'; transcript: ReturnType<typeof emitMcpTranscript>; callCount: number };

        if (format === 'mcp') {
          payload = {
            format: 'mcp',
            transcript: emitMcpTranscript(calls, startedAt),
            callCount: calls.length,
          };
        } else {
          payload = {
            format: 'playwright',
            spec: emitPlaywrightSpec(calls, { testName }),
            callCount: calls.length,
          };
        }

        if (clear) clearRecording();
        return jsonResult(payload);
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

import { z } from 'zod';
import { setHarRecording } from '../connection.js';
import { jsonResult, errorResult } from './_format.js';
import type { Telemetry } from '../telemetry.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

export function registerBatchTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'batch_run',
    'Meta-tool for multi-step flows. Pass a list of {tool, args} steps — the AI will execute them in order using the individual tool calls.',
    {
      steps: z.array(
        z.object({
          tool: z.string(),
          args: z.record(z.unknown()).optional(),
        }),
      ),
    },
    async (args) => {
      const { steps } = args as { steps: Array<{ tool: string; args?: Record<string, unknown> }> };
      try {
        return jsonResult({
          steps: steps.length,
          message: 'Execute these steps using the individual tools: ' + steps.map((s) => s.tool).join(' → '),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_record_har',
    'Start HAR recording. Note: HAR recording must be enabled at launch time — restart with harPath option for full capture.',
    {
      outputPath: z.string().optional(),
    },
    async (_args) => {
      try {
        setHarRecording(true);
        return jsonResult({
          recording: true,
          note: 'HAR recording must be enabled at launch time — restart with harPath option',
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_stop_har',
    'Stop HAR recording.',
    {},
    async (_args) => {
      try {
        setHarRecording(false);
        return jsonResult({ recording: false });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

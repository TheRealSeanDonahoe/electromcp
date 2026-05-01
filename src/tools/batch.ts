import { z } from 'zod';
import { connect, getConnectOptions, stopHar, stopVideo } from '../connection.js';
import { jsonResult, errorResult } from './_format.js';
import { resolveInstanceId, INSTANCE_ID_DESCRIPTION } from './_middleware.js';
import type { Telemetry } from '../telemetry.js';
import type { ToolResult } from '../types.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

export function registerBatchTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'batch_run',
    'Plan a multi-step interaction sequence. Returns an ordered step list for the AI to execute using individual tool calls — does NOT execute automatically. Use this to map out a flow, then call each tool in sequence.',
    {
      steps: z.array(
        z.object({
          tool: z.string(),
          args: z.record(z.unknown()).optional(),
        }),
      ),
    },
    async (args): Promise<ToolResult> => {
      const { steps } = args as { steps: Array<{ tool: string; args?: Record<string, unknown> }> };
      return jsonResult({
        steps: steps.length,
        plan: steps.map((s, i) => ({ step: i + 1, tool: s.tool, args: s.args ?? {} })),
        message: 'Execute each step in order using the individual tools: ' + steps.map((s) => s.tool).join(' → '),
      });
    },
  );

  server.tool(
    'app_record_har',
    'Start HAR network recording. Relaunches the app with Playwright HAR recording enabled. Requires the app to have been launched via app_launch (not app_connect). Call app_stop_har to flush and save the file.',
    {
      outputPath: z.string().describe('File path to write the HAR to, e.g. "/tmp/network.har"'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { outputPath, instanceId } = args as { outputPath: string; instanceId?: string };
      try {
        const id = resolveInstanceId(instanceId);
        const currentOpts = getConnectOptions(id);
        if (!currentOpts) {
          return errorResult(new Error('No app is connected. Call app_launch first, then app_record_har.'));
        }
        if (currentOpts.mode !== 'launch') {
          return errorResult(new Error('HAR recording requires launch mode. Use app_launch (not app_connect) before calling app_record_har.'));
        }
        await connect({ ...currentOpts, harPath: outputPath }, id);
        return jsonResult({
          recording: true,
          path: outputPath,
          note: 'App relaunched with HAR recording active. Call app_stop_har when done to flush the file.',
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_stop_har',
    'Stop HAR recording and save the file. Closes the Playwright context (which flushes the HAR per Playwright spec). The app session ends — call app_launch to reconnect.',
    {
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { instanceId } = args as { instanceId?: string };
      try {
        const harPath = await stopHar(resolveInstanceId(instanceId));
        return jsonResult({
          saved: true,
          path: harPath,
          note: 'HAR file saved. App session ended — call app_launch to reconnect.',
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_record_video',
    'Start video recording of the Electron app session. Relaunches the app with Playwright video recording enabled. Requires launch mode (app_launch, not app_connect). Call app_stop_video to flush and get the file path.',
    {
      outputDir: z.string().describe('Directory to write the video file to, e.g. "/tmp/videos"'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { outputDir, instanceId } = args as { outputDir: string; instanceId?: string };
      try {
        const id = resolveInstanceId(instanceId);
        const currentOpts = getConnectOptions(id);
        if (!currentOpts) {
          return errorResult(new Error('No app is connected. Call app_launch first, then app_record_video.'));
        }
        if (currentOpts.mode !== 'launch') {
          return errorResult(new Error('Video recording requires launch mode. Use app_launch (not app_connect) before calling app_record_video.'));
        }
        await connect({ ...currentOpts, videoDir: outputDir }, id);
        return jsonResult({
          recording: true,
          outputDir,
          note: 'App relaunched with video recording active. Call app_stop_video when done to get the file path.',
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_stop_video',
    'Stop video recording and save the file. Closes the Playwright context which finalizes the .webm video. The app session ends — call app_launch to reconnect.',
    {
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { instanceId } = args as { instanceId?: string };
      try {
        const videoPath = await stopVideo(resolveInstanceId(instanceId));
        return jsonResult({
          saved: true,
          path: videoPath,
          note: 'Video saved. App session ended — call app_launch to reconnect.',
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

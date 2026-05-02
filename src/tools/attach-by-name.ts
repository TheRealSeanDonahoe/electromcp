// ---------------------------------------------------------------------------
// app_attach_by_name (M7) — find a running Electron app by bundle name and
// attach to its --remote-debugging-port via the existing CDP attach machinery.
// ---------------------------------------------------------------------------
//
// Flow:
//   1. List Electron-looking processes via `ps`/`Get-Process`.
//   2. Filter by case-insensitive substring on the requested name.
//   3. From matches, pick the first with --remote-debugging-port in argv.
//   4. Call connect({ mode: 'attach', port }) with the discovered port.
//
// Three structured failure modes (ClassifiedError):
//   - 'not_connected': no Electron process matched the name at all.
//     (Reusing 'not_connected' since 'app_not_running' is not in ErrorCategory.)
//   - 'connection': matched but no --remote-debugging-port — the user must
//     relaunch with the flag.
//   - bubbled errors from connect() retain their own classification.
// ---------------------------------------------------------------------------

import { z } from 'zod';
import { connect } from '../connection.js';
import { ClassifiedError } from '../errors.js';
import { jsonResult, errorResult } from './_format.js';
import { resolveInstanceId, INSTANCE_ID_DESCRIPTION } from './_middleware.js';
import {
  listElectronProcesses,
  findByName,
  selectAttachable,
  relaunchCommandFor,
} from '../process-discovery/index.js';
import type { Telemetry } from '../telemetry.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

export function registerAttachByNameTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'app_attach_by_name',
    [
      'Attach to a running Electron app by its bundle name.',
      'Scans the OS process list, finds processes matching the name (case-insensitive),',
      'and attaches via CDP to the first one with --remote-debugging-port=N in its argv.',
      '',
      'If no process matches, throws not_connected with a relaunch command.',
      'If a process matches but has no debug port, throws connection with a relaunch command.',
    ].join('\n'),
    {
      name: z.string().describe('App bundle name to search for (e.g. "MyApp" or "Slack").'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args) => {
      const { name, instanceId } = args as { name: string; instanceId?: string };
      try {
        const id = resolveInstanceId(instanceId);
        const procs = await listElectronProcesses();
        const matches = findByName(procs, name);

        if (matches.length === 0) {
          throw new ClassifiedError(
            'not_connected',
            `No Electron process matched name ${JSON.stringify(name)}. Suggested relaunch: ${relaunchCommandFor(name)}`,
          );
        }

        const hit = selectAttachable(matches);
        if (!hit) {
          const first = matches[0];
          throw new ClassifiedError(
            'connection',
            `Found ${name} (pid=${first.pid}) but no --remote-debugging-port in argv. Suggested relaunch: ${relaunchCommandFor(name)}`,
          );
        }

        await connect({ mode: 'attach', port: hit.debugPort! }, id);
        return jsonResult({
          attached: true,
          instanceId: id,
          pid: hit.pid,
          port: hit.debugPort,
          name: hit.name,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

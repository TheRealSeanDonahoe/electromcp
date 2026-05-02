/**
 * M6 — MCP tool layer for multi-session / partition introspection.
 *
 * Wraps the pure helpers in `src/partitions/snapshot.ts` and registers them
 * with the MCP server. Every tool accepts an optional `instanceId` so callers
 * can target a specific Electron process in a multi-instance setup.
 *
 * Registered tools:
 *   - app_partitions          → list partitions in use
 *   - partition_snapshot      → dump cookies / localStorage / IDB / SWs
 *   - partition_assert_isolated → throw if two partitions share state
 *   - partition_clear         → wipe a partition's storage
 *
 * See `src/partitions/snapshot.ts` for documented coverage gaps.
 */
import { z } from 'zod';
import { getConnectionLive } from '../connection.js';
import { jsonResult, errorResult } from './_format.js';
import { runWithInstance, resolveInstanceId, INSTANCE_ID_DESCRIPTION } from './_middleware.js';
import { ClassifiedError } from '../errors.js';
import {
  listPartitions,
  snapshotPartition,
  clearPartition,
} from '../partitions/snapshot.js';
import type { Telemetry } from '../telemetry.js';

type Server = {
  tool: (
    name: string,
    description: string,
    schema: unknown,
    handler: (args: unknown) => Promise<unknown>,
  ) => void;
};

function requireElectronApp(conn: { electronApp?: unknown; mode: string }): asserts conn is {
  electronApp: import('playwright').ElectronApplication;
  mode: 'playwright-launch';
} {
  if (conn.mode !== 'playwright-launch' || !conn.electronApp) {
    throw new ClassifiedError(
      'invalid_input',
      'Partition introspection requires launch mode (electronApp). CDP-attach mode does not expose session APIs from the main process.',
    );
  }
}

export function registerPartitionTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'app_partitions',
    'List partition names currently in use by any open BrowserWindow. Approximation — partitions never bound to a window are not enumerable via public Electron APIs.',
    {
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (rawArgs) => {
      const args = rawArgs as { instanceId?: string };
      return runWithInstance(args.instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const conn = await getConnectionLive(resolveInstanceId(args.instanceId));
          requireElectronApp(conn);
          const partitions = await listPartitions(conn.electronApp);
          return jsonResult({ partitions });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  server.tool(
    'partition_snapshot',
    'Snapshot a named partition: cookies (full), localStorage (only for partitions with an open window), IndexedDB (high-level usage), and service workers (Electron 28+).',
    {
      name: z.string().min(1).describe('Partition name. Use "default" for the default session, or "persist:<id>" for a persistent partition.'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (rawArgs) => {
      const args = rawArgs as { name: string; instanceId?: string };
      return runWithInstance(args.instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const conn = await getConnectionLive(resolveInstanceId(args.instanceId));
          requireElectronApp(conn);
          const snap = await snapshotPartition(conn.electronApp, args.name);
          return jsonResult(snap);
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  server.tool(
    'partition_assert_isolated',
    'Assert two partitions do not share cookies or localStorage keys. Throws when overlap is non-empty.',
    {
      a: z.string().min(1).describe('First partition name.'),
      b: z.string().min(1).describe('Second partition name.'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (rawArgs) => {
      const args = rawArgs as { a: string; b: string; instanceId?: string };
      return runWithInstance(args.instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const conn = await getConnectionLive(resolveInstanceId(args.instanceId));
          requireElectronApp(conn);
          const [snapA, snapB] = await Promise.all([
            snapshotPartition(conn.electronApp, args.a),
            snapshotPartition(conn.electronApp, args.b),
          ]);

          // Cookie overlap: any cookie sharing both name AND domain across
          // partitions is a leak. Domain-scoped because `name` alone is too
          // noisy (every site has a `theme` cookie).
          const cookieKey = (c: { name: string; domain: string }) => `${c.name}@${c.domain}`;
          const cookieSetA = new Set(snapA.cookies.map(cookieKey));
          const cookieOverlap = snapB.cookies.map(cookieKey).filter((k) => cookieSetA.has(k));

          // localStorage overlap: any (origin, key) pair present in both.
          const lsKeysA = new Set<string>();
          for (const [origin, kv] of Object.entries(snapA.localStorage)) {
            for (const k of Object.keys(kv)) lsKeysA.add(`${origin}::${k}`);
          }
          const lsOverlap: string[] = [];
          for (const [origin, kv] of Object.entries(snapB.localStorage)) {
            for (const k of Object.keys(kv)) {
              if (lsKeysA.has(`${origin}::${k}`)) lsOverlap.push(`${origin}::${k}`);
            }
          }

          const isolated = cookieOverlap.length === 0 && lsOverlap.length === 0;
          const result = {
            isolated,
            overlap: {
              cookies: cookieOverlap,
              localStorage: lsOverlap,
            },
          };
          if (!isolated) {
            throw new ClassifiedError(
              'invalid_input',
              `Partitions ${JSON.stringify(args.a)} and ${JSON.stringify(args.b)} are NOT isolated: ${JSON.stringify(result.overlap)}`,
            );
          }
          return jsonResult(result);
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  server.tool(
    'partition_clear',
    'Wipe storage data (cookies, localStorage, IDB, caches) for the named partition.',
    {
      name: z.string().min(1).describe('Partition name. Use "default" for the default session.'),
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (rawArgs) => {
      const args = rawArgs as { name: string; instanceId?: string };
      return runWithInstance(args.instanceId, { autoWindowSwitch: false }, async () => {
        try {
          const conn = await getConnectionLive(resolveInstanceId(args.instanceId));
          requireElectronApp(conn);
          await clearPartition(conn.electronApp, args.name);
          return jsonResult({ ok: true });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );
}

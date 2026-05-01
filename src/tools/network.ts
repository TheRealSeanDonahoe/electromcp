/**
 * T1.6 — Network emulation tool.
 *
 * Exposes `app_network_emulate({ profile, latencyMs?, downloadKbps?, uploadKbps? })`.
 *
 * Drives Chrome DevTools Protocol's `Network.emulateNetworkConditions` against
 * the renderer page via Playwright's BrowserContext.newCDPSession(page).
 *
 * Note (renderer-only): this throttles the chromium renderer's network stack.
 * Main-process Node.js fetch / net is *not* throttled — that requires a
 * separate transport hook and is explicitly out of scope for v2.0.
 *
 * CDP session pattern (reusable for future observer-track tools):
 *   const conn = await getConnectionLive();
 *   const session = await conn.page.context().newCDPSession(conn.page);
 *   await session.send('Network.<command>', { ... });
 *   await session.detach();   // best-effort cleanup
 *
 * Works for both `playwright-launch` and `cdp-attach` connection modes
 * because BrowserContext is reachable from `page.context()` in either case.
 */
import { z } from 'zod';
import type { BrowserContext, CDPSession, Page } from 'playwright';
import { getConnectionLive } from '../connection.js';
import { jsonResult, errorResult } from './_format.js';
import { ClassifiedError } from '../errors.js';
import type { Telemetry } from '../telemetry.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

type Profile = 'offline' | 'slow-3g' | 'fast-3g' | 'custom' | 'reset';

interface CdpNetworkConditions {
  offline: boolean;
  latency: number;
  downloadThroughput: number;
  uploadThroughput: number;
}

const PROFILE_PRESETS: Record<Exclude<Profile, 'custom'>, CdpNetworkConditions> = {
  offline:   { offline: true,  latency: 0,   downloadThroughput: 0,      uploadThroughput: 0 },
  'slow-3g': { offline: false, latency: 400, downloadThroughput: 50_000, uploadThroughput: 50_000 },
  'fast-3g': { offline: false, latency: 150, downloadThroughput: 188_743, uploadThroughput: 86_400 },
  reset:     { offline: false, latency: 0,   downloadThroughput: -1,     uploadThroughput: -1 },
};

function kbpsToBytesPerSec(kbps: number): number {
  // CDP wants bytes/sec; kbps here is kilobits/sec. 1 KB = 1024 B, 1 kbit = 1000 b.
  // Use the standard Chromium convention: kbps * 1000 / 8 = bytes/sec.
  return Math.max(0, Math.floor((kbps * 1000) / 8));
}

function buildConditions(args: {
  profile: Profile;
  latencyMs?: number;
  downloadKbps?: number;
  uploadKbps?: number;
}): CdpNetworkConditions {
  if (args.profile === 'custom') {
    if (
      args.latencyMs === undefined ||
      args.downloadKbps === undefined ||
      args.uploadKbps === undefined
    ) {
      throw new ClassifiedError(
        'invalid_input',
        'profile=custom requires latencyMs, downloadKbps, and uploadKbps to all be provided.',
      );
    }
    return {
      offline: false,
      latency: Math.max(0, Math.floor(args.latencyMs)),
      downloadThroughput: kbpsToBytesPerSec(args.downloadKbps),
      uploadThroughput: kbpsToBytesPerSec(args.uploadKbps),
    };
  }
  return { ...PROFILE_PRESETS[args.profile] };
}

/**
 * Acquire (and cache, page-keyed) a CDP session bound to the renderer page.
 * Future observer-track tools (perf, IPC traffic, network listen) can copy this
 * pattern: one CDP session per page, lazily created, reset when page changes.
 */
type CachedSession = { page: Page; context: BrowserContext; session: CDPSession };
let _cached: CachedSession | null = null;

async function getCdpSession(): Promise<CDPSession> {
  const conn = await getConnectionLive();
  const page = conn.page;
  const context = page.context();

  if (_cached && _cached.page === page && _cached.context === context) {
    return _cached.session;
  }

  // Drop any stale session bound to a previous page/context.
  if (_cached) {
    try { await _cached.session.detach(); } catch { /* ignore */ }
    _cached = null;
  }

  const session = await context.newCDPSession(page);
  _cached = { page, context, session };
  return session;
}

/** Test/teardown helper — drop the cached CDP session if present. */
export async function _resetNetworkCdpSession(): Promise<void> {
  if (!_cached) return;
  try { await _cached.session.detach(); } catch { /* ignore */ }
  _cached = null;
}

export function registerNetworkTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'app_network_emulate',
    'Emulate renderer network conditions via CDP. Profiles: offline | slow-3g | fast-3g | custom | reset. Affects renderer fetch/XHR only — main-process Node.js fetch is not throttled.',
    {
      profile: z.enum(['offline', 'slow-3g', 'fast-3g', 'custom', 'reset']),
      latencyMs: z.number().nonnegative().optional(),
      downloadKbps: z.number().nonnegative().optional(),
      uploadKbps: z.number().nonnegative().optional(),
    },
    async (rawArgs) => {
      const args = rawArgs as {
        profile: Profile;
        latencyMs?: number;
        downloadKbps?: number;
        uploadKbps?: number;
      };
      try {
        const conditions = buildConditions(args);
        const session = await getCdpSession();
        await session.send('Network.enable');
        await session.send('Network.emulateNetworkConditions', conditions);
        return jsonResult({
          applied: args.profile,
          conditions,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

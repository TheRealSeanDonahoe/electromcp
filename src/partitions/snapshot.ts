/**
 * M6 — Multi-session / partition introspection.
 *
 * Pure helpers (no MCP registration here). The MCP tool layer lives in
 * `src/tools/partitions.ts` and just wraps these.
 *
 * What this module gives you:
 *   - `listPartitions(app)` — best-effort enumeration of partition names that
 *     are currently in use by any open BrowserWindow.
 *   - `snapshotPartition(app, name)` — dump cookies, plus best-effort
 *     localStorage / IndexedDB / service-worker views.
 *   - `clearPartition(app, name)` — wipe storage data for the named partition.
 *
 * COVERAGE NOTES (don't pretend, document):
 *
 * 1) `listPartitions` — Electron exposes no public API to enumerate every
 *    partition the renderer ever asked for. We approximate by walking
 *    `BrowserWindow.getAllWindows()` and reading each `webContents.session`
 *    storage path; partitions never bound to a window are invisible to us.
 *    This matches what most Electron apps actually use in practice.
 *
 * 2) `localStorage` is per-origin and per-partition. There is no main-process
 *    API to enumerate keys for an arbitrary origin. We collect localStorage
 *    only for origins that have an associated open window in the same
 *    partition — by evaluating `Object.entries(localStorage)` inside that
 *    page. Partitions with no open window get `localStorage: {}` here. This
 *    is a documented gap, not a bug; the alternative would be a much heavier
 *    headless-renderer-per-origin pass.
 *
 * 3) `indexedDb` returns high-level usage counters via
 *    `session.getStorageUsage()` on Electron versions that support it; older
 *    versions fall back to a single aggregate entry. Per-DB enumeration
 *    requires a CDP `Storage.getStorageKeyForFrame` round-trip from a live
 *    page in the partition, which is currently out of scope.
 *
 * 4) `serviceWorkers` uses `session.serviceWorkers.getAllRegistrations()` if
 *    the API is present (Electron 28+). On older runtimes we return `[]`.
 */

import type { ElectronApplication } from 'playwright';

export interface PartitionCookie {
  name: string;
  domain: string;
  path: string;
  expirationDate?: number;
  httpOnly: boolean;
  secure: boolean;
}

export interface PartitionIndexedDbEntry {
  origin: string;
  databases: Array<{ name: string; version: number }>;
}

export interface PartitionServiceWorker {
  scope: string;
  scriptUrl: string;
  status: string;
}

export interface PartitionSnapshot {
  name: string;
  cookies: PartitionCookie[];
  /** origin → { key: value }. Empty for origins with no open window. */
  localStorage: Record<string, Record<string, string>>;
  indexedDb: PartitionIndexedDbEntry[];
  serviceWorkers: PartitionServiceWorker[];
}

/**
 * Enumerate partition names currently in use. Approximated by walking open
 * BrowserWindows and deriving the partition name from each window's session.
 * Partitions that were created but never bound to a window are not visible.
 */
export async function listPartitions(electronApp: ElectronApplication): Promise<string[]> {
  // electronApp.evaluate runs in the main process. We collect a best-effort
  // partition name per window by examining its session.storagePath. Default
  // (non-persistent) sessions return null/empty path → represented as
  // 'default'. Persisted sessions surface as 'persist:<name>'.
  const names = await electronApp.evaluate(({ BrowserWindow }) => {
    const wins = BrowserWindow.getAllWindows();
    const out: string[] = [];
    for (const w of wins) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const wc: any = w.webContents;
        const sess = wc?.session;
        if (!sess) continue;
        // Two heuristics:
        //  (a) session.storagePath ends in `Partitions/<name>` for persistent
        //      partitions on Electron 12+.
        //  (b) defaults / in-memory partitions return the user-data path.
        const storagePath: string | undefined = typeof sess.getStoragePath === 'function'
          ? sess.getStoragePath()
          : undefined;
        if (storagePath && /Partitions[\/\\]([^\/\\]+)/.test(storagePath)) {
          const m = storagePath.match(/Partitions[\/\\]([^\/\\]+)/);
          if (m && m[1]) {
            out.push(`persist:${m[1]}`);
            continue;
          }
        }
        // Fallback: try the documented (but undocumented-stability) internal
        // tag. Some Electron versions expose `_partition` on the WebContents.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const tag = (wc as any)._partition || (wc as any).partition;
        if (typeof tag === 'string' && tag.length > 0) {
          out.push(tag);
          continue;
        }
        out.push('default');
      } catch {
        // ignore per-window errors
      }
    }
    // dedupe preserving order
    return Array.from(new Set(out));
  });
  return names;
}

/**
 * Snapshot a named partition. See module-level COVERAGE NOTES for what's
 * comprehensive vs. best-effort.
 */
export async function snapshotPartition(
  electronApp: ElectronApplication,
  name: string,
): Promise<PartitionSnapshot> {
  // 1) Cookies + service workers + indexedDb usage in main-process.
  const main = await electronApp.evaluate(async ({ session, BrowserWindow }, partitionName) => {
    const sess = partitionName === 'default'
      ? session.defaultSession
      : session.fromPartition(partitionName);

    const cookies: Array<Record<string, unknown>> = [];
    try {
      const raw = await sess.cookies.get({});
      for (const c of raw) {
        cookies.push({
          name: c.name,
          domain: c.domain ?? '',
          path: c.path ?? '/',
          expirationDate: c.expirationDate,
          httpOnly: !!c.httpOnly,
          secure: !!c.secure,
        });
      }
    } catch {
      // ignore — return empty cookie list
    }

    let serviceWorkers: Array<Record<string, unknown>> = [];
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sw: any = (sess as any).serviceWorkers;
      if (sw && typeof sw.getAllRegistrations === 'function') {
        const regs = await sw.getAllRegistrations();
        serviceWorkers = (regs || []).map((r: Record<string, unknown>) => ({
          scope: String(r.scope ?? ''),
          scriptUrl: String(r.scriptUrl ?? ''),
          status: String((r as { status?: unknown }).status ?? 'unknown'),
        }));
      }
    } catch {
      // older Electron: leave serviceWorkers = []
    }

    let indexedDb: Array<{ origin: string; databases: Array<{ name: string; version: number }> }> = [];
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const usage = await (sess as any).getStorageUsage?.();
      if (usage) {
        // Electron returns a single aggregate (no per-origin breakdown via
        // public API); represent it as one synthetic entry so consumers can
        // tell there *was* IDB activity vs. truly empty.
        indexedDb = [{
          origin: '*',
          databases: [],
        }];
        // Some versions expose a per-origin usage map in `usage.usage` or
        // similar; surface anything we can without throwing.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const u: any = usage;
        if (Array.isArray(u.indexedDbUsages)) {
          indexedDb = u.indexedDbUsages.map((x: { origin?: unknown }) => ({
            origin: String(x.origin ?? '*'),
            databases: [],
          }));
        }
      }
    } catch {
      // ignore — leave indexedDb = []
    }

    // Best-effort: figure out which open windows belong to this partition,
    // so the renderer-side localStorage walk knows where to evaluate.
    const winIds: number[] = [];
    for (const w of BrowserWindow.getAllWindows()) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const ws: any = (w.webContents as any).session;
        if (ws === sess) winIds.push(w.id);
      } catch {
        // ignore
      }
    }

    return { cookies, serviceWorkers, indexedDb, winIds };
  }, name);

  // 2) localStorage walk (renderer-side) for any windows in this partition.
  const localStorage: Record<string, Record<string, string>> = {};
  for (const winId of main.winIds) {
    try {
      const dump = await electronApp.evaluate(async ({ BrowserWindow }, id) => {
        const w = BrowserWindow.fromId(id);
        if (!w) return null;
        // Run in renderer to enumerate localStorage entries for the page's origin.
        const { origin, entries } = await w.webContents.executeJavaScript(`(() => {
          const out = {};
          try {
            for (let i = 0; i < localStorage.length; i++) {
              const k = localStorage.key(i);
              if (k != null) out[k] = localStorage.getItem(k) ?? '';
            }
          } catch {}
          return { origin: location.origin, entries: out };
        })()`, true);
        return { origin: String(origin ?? ''), entries: entries as Record<string, string> };
      }, winId);
      if (dump && dump.origin) {
        localStorage[dump.origin] = dump.entries;
      }
    } catch {
      // ignore — leave that origin out
    }
  }

  return {
    name,
    cookies: main.cookies as unknown as PartitionCookie[],
    localStorage,
    indexedDb: main.indexedDb as unknown as PartitionIndexedDbEntry[],
    serviceWorkers: main.serviceWorkers as unknown as PartitionServiceWorker[],
  };
}

/**
 * Wipe storage data for the named partition. Wraps `session.clearStorageData`
 * with no filter (clears everything).
 */
export async function clearPartition(
  electronApp: ElectronApplication,
  name: string,
): Promise<void> {
  await electronApp.evaluate(async ({ session }, partitionName) => {
    const sess = partitionName === 'default'
      ? session.defaultSession
      : session.fromPartition(partitionName);
    await sess.clearStorageData();
  }, name);
}

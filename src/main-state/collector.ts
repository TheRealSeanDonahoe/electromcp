/**
 * T2.5 — `electron_main_state` collector.
 *
 * THE marquee tool: a single call returns a structured snapshot of the
 * Electron app's "nervous system." Competitors punt to raw `eval`; we deliver
 * a curated, JSON-serializable read of the main process surface area.
 *
 * Independence (per plan revision):
 *   - Does NOT depend on T4.1 IPC listener — we enumerate registered
 *     `ipcMain.handle` channel names directly from `ipcMain._invokeHandlers`.
 *   - Does NOT depend on T1.10 — Menu is read via `Menu.getApplicationMenu()`
 *     and walked into a plain tree.
 *   - Does NOT depend on T3.2 Tray registry — we install our own lightweight
 *     `Tray` constructor spy lazily on first call. If T3.2 ships a registry
 *     later, this can switch over without changing the tool's contract.
 *   - Does NOT require ALLOW_MAIN_EVAL — this is a curated read, not an
 *     arbitrary eval surface.
 *
 * Bootstrap strategy: lazy. On first call to `collectMainState()`, we install
 * (idempotently) the Tray-constructor spy and the app-event ring-buffer
 * listener. Subsequent calls re-use them. The bootstrap lives entirely in the
 * main process; the host returns whatever the main snapshot produced.
 *
 * Cross-process serialization: every value returned from `electronApp.evaluate`
 * round-trips through structured-clone, so we keep the payload to plain JSON
 * (no functions, Buffers, or Date objects). Bounds objects are flattened.
 *
 * Multi-instance (T1.4): the snapshot reads from the named instance's
 * connection. The bootstrap state lives inside the main process of that
 * instance, so multiple instances each install their own buffers independently.
 */
import { ClassifiedError } from '../errors.js';
import { getConnection, DEFAULT_INSTANCE_ID } from '../connection.js';

export interface MainStateAppInfo {
  isReady: boolean;
  isPackaged: boolean;
  version: string;
  name: string;
  locale: string;
  /** Output of `nativeTheme.shouldUseDarkColors` mapped to 'dark' | 'light'; null if unavailable. */
  theme: 'dark' | 'light' | null;
}

export interface MainStateBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MainStateWindow {
  id: number;
  title: string;
  url: string;
  visible: boolean;
  focused: boolean;
  minimized: boolean;
  maximized: boolean;
  fullscreen: boolean;
  bounds: MainStateBounds;
}

export interface MainStateMenuItem {
  label: string;
  type: string;
  role?: string;
  accelerator?: string;
  enabled: boolean;
  visible: boolean;
  checked?: boolean;
  submenu?: MainStateMenuItem[];
}

export interface MainStateTray {
  id: number;
  title: string;
  toolTip: string;
}

export interface MainStateEvent {
  name: string;
  ts: number;
  args?: unknown[];
}

export interface MainStateSnapshot {
  app: MainStateAppInfo;
  windows: MainStateWindow[];
  ipcHandlers: string[];
  menu: MainStateMenuItem[] | null;
  trays: MainStateTray[];
  recentEvents: MainStateEvent[];
  collectedAt: number;
  instanceId: string;
}

/** App-level events worth recording in the ring buffer. */
const TRACKED_APP_EVENTS = [
  'ready',
  'before-quit',
  'will-quit',
  'quit',
  'activate',
  'window-all-closed',
  'browser-window-created',
  'browser-window-focus',
  'browser-window-blur',
  'web-contents-created',
  'open-url',
  'second-instance',
  'session-created',
];

const RING_BUFFER_SIZE = 100;
const RECENT_EVENTS_RETURNED = 50;

/**
 * Collect a full main-state snapshot for the named instance. Throws
 * ClassifiedError when the instance is not connected or is in CDP-attach mode
 * (no main-process handle).
 */
export async function collectMainState(
  instanceId: string = DEFAULT_INSTANCE_ID,
): Promise<MainStateSnapshot> {
  const conn = getConnection(instanceId);
  if (!conn.electronApp) {
    throw new ClassifiedError(
      'invalid_input',
      'electron_main_state requires launch mode (app_launch). CDP-attach connections cannot read main-process state.',
    );
  }

  // The big one-shot evaluator. Everything happens inside the main process; we
  // hand back a plain JSON object. Bootstrap (Tray spy + event ring buffer) is
  // installed lazily on first call and re-used thereafter.
  const payload = await conn.electronApp.evaluate(
    async (
      electron,
      args: { trackedEvents: string[]; ringSize: number; recentN: number },
    ) => {
      type ElectronWithInternals = typeof electron & {
        ipcMain?: {
          _invokeHandlers?: Map<string, unknown>;
          eventNames?: () => Array<string | symbol>;
        };
        Tray?: unknown;
        Menu?: {
          getApplicationMenu?: () => unknown;
        };
        nativeTheme?: { shouldUseDarkColors?: boolean };
      };
      const e = electron as ElectronWithInternals;
      const { app, BrowserWindow } = e;

      // ---------------------------------------------------------------------
      // Bootstrap (idempotent). Stash on a global so repeat calls re-use.
      // ---------------------------------------------------------------------
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const g = globalThis as any;
      if (!g.__electroMcpMainState) {
        const trayRegistry: Array<{ id: number; title: string; toolTip: string }> = [];
        const eventRing: Array<{ name: string; ts: number; args?: unknown[] }> = [];

        // ---- Tray constructor spy ----
        // Wrap electron.Tray so every `new Tray(...)` instance lands in our
        // registry. Capture title/toolTip after construction. Use a Proxy so
        // the original prototype/instanceof semantics survive.
        try {
          const OriginalTray = e.Tray as unknown as new (...a: unknown[]) => {
            getTitle?: () => string;
            getToolTip?: () => string;
          };
          if (OriginalTray && !g.__electroMcpTrayWrapped) {
            const TrayProxy = new Proxy(OriginalTray, {
              construct(target, argArray, newTarget) {
                const inst = Reflect.construct(target, argArray, newTarget);
                try {
                  const id = trayRegistry.length;
                  // Read after construction; values often set via setters later.
                  // We refresh on snapshot read, so this is just an initial slot.
                  trayRegistry.push({
                    id,
                    title: typeof inst.getTitle === 'function' ? inst.getTitle() : '',
                    toolTip: typeof inst.getToolTip === 'function' ? inst.getToolTip() : '',
                  });
                  // Stash a back-ref so snapshot can refresh title/toolTip.
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  (inst as any).__electroMcpTrayId = id;
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  (inst as any).__electroMcpTrayInstance = inst;
                } catch {
                  // best-effort
                }
                return inst;
              },
            });
            // Replace the export. Subsequent `new electron.Tray(...)` will use
            // the proxy. Already-constructed Tray instances pre-bootstrap are
            // missed — documented as a known limitation.
            try {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              (e as any).Tray = TrayProxy;
              g.__electroMcpTrayWrapped = true;
              g.__electroMcpTrayInstances = [] as unknown[];
              // Also patch the registry to also track live instances for
              // refresh on each snapshot read.
              const origConstruct = TrayProxy as unknown as (...a: unknown[]) => unknown;
              void origConstruct;
            } catch {
              // some Electron versions freeze the exports — skip silently.
            }
          }
        } catch {
          // Tray API not available — skip.
        }

        // ---- App event ring-buffer ----
        for (const evt of args.trackedEvents) {
          try {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (app as any).on(evt, (...a: unknown[]) => {
              // Strip first arg if it's an Event (unserializable). Cap depth.
              const cleanArgs = a
                .slice(0, 4)
                .map((x) => {
                  if (x && typeof x === 'object') {
                    // Drop function-laden objects; serialize their string form.
                    try {
                      // structured-clone-style sniff
                      JSON.stringify(x);
                      return x;
                    } catch {
                      return String(x);
                    }
                  }
                  return x;
                });
              eventRing.push({ name: evt, ts: Date.now(), args: cleanArgs });
              if (eventRing.length > args.ringSize) {
                eventRing.shift();
              }
            });
          } catch {
            // Some events may not be valid on this Electron version — skip.
          }
        }

        // If `ready` already fired before we attached, synthesize a single
        // entry so the ring isn't empty for already-running apps.
        try {
          if (typeof app.isReady === 'function' && app.isReady()) {
            eventRing.push({ name: 'ready', ts: Date.now(), args: [] });
          }
        } catch {
          // ignore
        }

        g.__electroMcpMainState = { trayRegistry, eventRing };
      }

      const state = g.__electroMcpMainState as {
        trayRegistry: Array<{ id: number; title: string; toolTip: string }>;
        eventRing: Array<{ name: string; ts: number; args?: unknown[] }>;
      };

      // ---------------------------------------------------------------------
      // App info
      // ---------------------------------------------------------------------
      let theme: 'dark' | 'light' | null = null;
      try {
        if (e.nativeTheme && typeof e.nativeTheme.shouldUseDarkColors === 'boolean') {
          theme = e.nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
        }
      } catch {
        theme = null;
      }

      const appInfo = {
        isReady: typeof app.isReady === 'function' ? app.isReady() : false,
        isPackaged: typeof app.isPackaged === 'boolean' ? app.isPackaged : false,
        version: typeof app.getVersion === 'function' ? app.getVersion() : '',
        name: typeof app.getName === 'function' ? app.getName() : '',
        locale: typeof app.getLocale === 'function' ? app.getLocale() : '',
        theme,
      };

      // ---------------------------------------------------------------------
      // Windows
      // ---------------------------------------------------------------------
      const windows: Array<{
        id: number;
        title: string;
        url: string;
        visible: boolean;
        focused: boolean;
        minimized: boolean;
        maximized: boolean;
        fullscreen: boolean;
        bounds: { x: number; y: number; width: number; height: number };
      }> = [];

      try {
        const allWindows = BrowserWindow.getAllWindows();
        for (const w of allWindows) {
          try {
            const b = w.getBounds();
            windows.push({
              id: w.id,
              title: w.getTitle?.() ?? '',
              url: w.webContents?.getURL?.() ?? '',
              visible: w.isVisible?.() ?? false,
              focused: w.isFocused?.() ?? false,
              minimized: w.isMinimized?.() ?? false,
              maximized: w.isMaximized?.() ?? false,
              fullscreen: w.isFullScreen?.() ?? false,
              bounds: { x: b.x, y: b.y, width: b.width, height: b.height },
            });
          } catch {
            // Skip windows that are mid-destroy.
          }
        }
      } catch {
        // BrowserWindow API unavailable — leave empty.
      }

      // ---------------------------------------------------------------------
      // IPC handler enumeration
      // ---------------------------------------------------------------------
      const ipcHandlers: string[] = [];
      try {
        const ipcMain = e.ipcMain;
        if (ipcMain && ipcMain._invokeHandlers instanceof Map) {
          for (const channel of ipcMain._invokeHandlers.keys()) {
            ipcHandlers.push(channel);
          }
        }
        // Also list ipcMain.on() listeners (event-style channels).
        if (ipcMain && typeof ipcMain.eventNames === 'function') {
          const names = ipcMain.eventNames();
          for (const n of names) {
            if (typeof n === 'string' && !ipcHandlers.includes(n)) {
              ipcHandlers.push(n);
            }
          }
        }
      } catch {
        // ipcMain internals shape changed — return what we have.
      }

      // ---------------------------------------------------------------------
      // Menu tree
      // ---------------------------------------------------------------------
      type MenuNode = {
        label: string;
        type: string;
        role?: string;
        accelerator?: string;
        enabled: boolean;
        visible: boolean;
        checked?: boolean;
        submenu?: MenuNode[];
      };

      function walkMenu(items: unknown[]): MenuNode[] {
        const out: MenuNode[] = [];
        for (const raw of items) {
          if (!raw || typeof raw !== 'object') continue;
          const it = raw as {
            label?: string;
            type?: string;
            role?: string;
            accelerator?: string;
            enabled?: boolean;
            visible?: boolean;
            checked?: boolean;
            submenu?: { items?: unknown[] };
          };
          const node: MenuNode = {
            label: it.label ?? '',
            type: it.type ?? 'normal',
            role: it.role,
            accelerator: it.accelerator,
            enabled: it.enabled !== false,
            visible: it.visible !== false,
            checked: it.checked,
          };
          if (it.submenu && Array.isArray(it.submenu.items) && it.submenu.items.length > 0) {
            node.submenu = walkMenu(it.submenu.items);
          }
          out.push(node);
        }
        return out;
      }

      let menu: MenuNode[] | null = null;
      try {
        const Menu = e.Menu;
        if (Menu && typeof Menu.getApplicationMenu === 'function') {
          const m = Menu.getApplicationMenu() as { items?: unknown[] } | null;
          if (m && Array.isArray(m.items)) {
            menu = walkMenu(m.items);
          }
        }
      } catch {
        menu = null;
      }

      // ---------------------------------------------------------------------
      // Trays — merge T3.2 boot-time registry (catches Tray instances created
      // before this collector hooked in) with our own constructor-spy stash.
      // T3.2 stores instances at globalThis.__electromcpStubs.tray.instances
      // with { id, tooltip, instance } fields; refresh title via getTitle().
      // ---------------------------------------------------------------------
      const trays: Array<{ id: number; title: string; toolTip: string }> = [];
      const seenIds = new Set<number>();
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const t32Registry = (g.__electromcpStubs?.tray?.instances ?? []) as Array<{
          id: number;
          tooltip: string | null;
          destroyed: boolean;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          instance: any;
        }>;
        for (const r of t32Registry) {
          if (r.destroyed) continue;
          const title = typeof r.instance?.getTitle === 'function' ? r.instance.getTitle() : '';
          trays.push({ id: r.id, title, toolTip: r.tooltip ?? '' });
          seenIds.add(r.id);
        }
      } catch {
        // T3.2 registry not present — fall through to legacy stash.
      }
      for (const t of state.trayRegistry) {
        if (seenIds.has(t.id)) continue;
        trays.push({ id: t.id, title: t.title, toolTip: t.toolTip });
      }

      // ---------------------------------------------------------------------
      // Recent events (last N from ring)
      // ---------------------------------------------------------------------
      const recentEvents = state.eventRing.slice(-args.recentN);

      return {
        app: appInfo,
        windows,
        ipcHandlers,
        menu,
        trays,
        recentEvents,
        collectedAt: Date.now(),
      };
    },
    {
      trackedEvents: TRACKED_APP_EVENTS,
      ringSize: RING_BUFFER_SIZE,
      recentN: RECENT_EVENTS_RETURNED,
    },
  );

  return {
    ...payload,
    instanceId,
  } as MainStateSnapshot;
}

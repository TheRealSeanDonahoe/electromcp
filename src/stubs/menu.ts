// T3.1 — Menu stub installer.
//
// Strategy: Menu is native-backed. Stub at the *construction* call sites —
// `Menu.setApplicationMenu()` and `Menu.buildFromTemplate()` — not on the
// resulting instance methods (which are C++-bound and cannot be mutated
// through JS reliably).
//
// install() spies BOTH static methods and stores the captured menu-template
// tree on `globalThis.__electromcpStubs.menu.trees` so a follow-up
// `menu_click({ path })` tool call can walk the tree and invoke the matching
// item's `click` callback.
//
// MODE — passthrough vs suppress (added 2026-05-07 alongside the blank-screen
// fix). `setApplicationMenu` recording is the constant; what differs is
// whether we ALSO call the native impl:
//   - 'passthrough' (default, used by auto-install at launch): record + call
//     through to native so OS-level wiring (focus, accelerators, dock menu
//     chaining on macOS) still runs. This is what `connect()` uses when
//     `stubMode === 'auto'` so the user app's menu still works during
//     automated drives.
//   - 'suppress' (used by the explicit `electron_stub_menu` MCP tool):
//     record + return null, suppressing the native menu mutation so an
//     automated test does not pollute the OS menu bar.
//
// The mode is stored on the registry; subsequent re-installs that change
// mode update it in place (idempotent re-arm).
//
// All functions in this file are designed to round-trip through Playwright's
// `electronApp.evaluate(fn, arg)` which serializes the function source and
// runs it in the Electron main process. They MUST be self-contained: no
// closure references, no imports, only `electron` (first arg) + `globalThis`.

/**
 * Main-process function: install the menu stub. Run via electronApp.evaluate().
 * Idempotent. If already installed and a different `mode` is passed, the mode
 * is updated in place (so callers can flip 'passthrough'<->'suppress' without
 * a full reinstall cycle).
 *
 * @param arg.mode 'passthrough' (default): record + call native.
 *                 'suppress': record + return null without calling native.
 */
export function installMenuStubInMain(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  electron: any,
  arg?: { mode?: 'passthrough' | 'suppress' },
): { installed: boolean; alreadyInstalled: boolean; mode: 'passthrough' | 'suppress' } {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  g.__electromcpStubs = g.__electromcpStubs || {};
  const requestedMode: 'passthrough' | 'suppress' = arg?.mode ?? 'passthrough';
  if (g.__electromcpStubs.menu && g.__electromcpStubs.menu.installed) {
    g.__electromcpStubs.menu.mode = requestedMode;
    return { installed: false, alreadyInstalled: true, mode: requestedMode };
  }

  const Menu = electron.Menu;
  if (!Menu || typeof Menu.setApplicationMenu !== 'function' || typeof Menu.buildFromTemplate !== 'function') {
    throw new Error('electron.Menu surface unexpected — stub install aborted');
  }

  const origSet = Menu.setApplicationMenu;
  const origBuild = Menu.buildFromTemplate;

  // Per-tree registry. Most apps install one menu but support multi via id.
  const trees: Array<{ id: number; template: unknown; setAt: number }> = [];
  let nextId = 1;

  // Initialise registry shape FIRST so the wrappers can safely reference it.
  g.__electromcpStubs.menu = {
    installed: true,
    mode: requestedMode,
    trees,
    lastTemplate: null,
    lastSetId: null,
    _origSet: origSet,
    _origBuild: origBuild,
    _restore(): void {
      Menu.setApplicationMenu = origSet;
      Menu.buildFromTemplate = origBuild;
      g.__electromcpStubs.menu.installed = false;
    },
  };

  // Wrapper for buildFromTemplate — capture template, return a synthetic Menu
  // that the app can hand to setApplicationMenu(). We still call the original
  // (so the returned Menu is a real instance with the right shape) but we
  // memoize the template alongside it.
  Menu.buildFromTemplate = function stubbedBuildFromTemplate(template: unknown): unknown {
    // Defensive: deep-snapshot the template (functions stay by reference for click).
    const snapshot = template;
    let realMenu: unknown;
    try {
      realMenu = origBuild.call(Menu, template);
    } catch {
      // If the native call fails (e.g. linux without display), return a stand-in.
      realMenu = { __electromcpStubMenu: true, items: template };
    }
    // Stash the template on the returned instance so setApplicationMenu can
    // associate them. WeakMap-style via property since Menu may be a C++ obj.
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (realMenu as any).__electromcpTemplate = snapshot;
    } catch {
      // some native objects reject property writes; fall back to side-channel
      g.__electromcpStubs.menu.lastTemplate = snapshot;
    }
    return realMenu;
  };

  Menu.setApplicationMenu = function stubbedSetApplicationMenu(menu: unknown): unknown {
    let template: unknown;
    if (menu && typeof menu === 'object') {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      template = (menu as any).__electromcpTemplate ?? g.__electromcpStubs.menu.lastTemplate ?? null;
    }
    if (template === undefined || template === null) template = null;
    const id = nextId++;
    trees.push({ id, template, setAt: Date.now() });
    g.__electromcpStubs.menu.lastSetId = id;
    // Mode is read at call-time so callers can flip passthrough<->suppress
    // without re-installing.
    const mode = g.__electromcpStubs.menu.mode;
    if (mode === 'suppress') {
      return null;
    }
    try {
      return origSet.call(Menu, menu);
    } catch {
      return null;
    }
  };

  return { installed: true, alreadyInstalled: false, mode: requestedMode };
}

/**
 * Main-process function: walk the most-recently-set menu template tree by
 * `path` (e.g. "File > Save") and invoke the matching item's `click` callback.
 * Returns audit info: which path was matched, whether the click callback fired,
 * any error thrown by the click handler.
 */
export function clickMenuInMain(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  electron: any,
  arg: { path: string; treeId?: number },
): {
  ok: boolean;
  matchedPath: string[] | null;
  clicked: boolean;
  error: string | null;
  reason?: string;
} {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  const stubs = g.__electromcpStubs;
  if (!stubs || !stubs.menu || !stubs.menu.installed) {
    return { ok: false, matchedPath: null, clicked: false, error: null, reason: 'menu stub not installed' };
  }
  const trees = stubs.menu.trees as Array<{ id: number; template: unknown }>;
  if (trees.length === 0) {
    return { ok: false, matchedPath: null, clicked: false, error: null, reason: 'no menu has been set yet' };
  }
  const target = arg.treeId
    ? trees.find((t) => t.id === arg.treeId)
    : trees[trees.length - 1];
  if (!target) {
    return { ok: false, matchedPath: null, clicked: false, error: null, reason: `no tree with id=${arg.treeId}` };
  }

  const segments = String(arg.path)
    .split('>')
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) {
    return { ok: false, matchedPath: null, clicked: false, error: null, reason: 'empty path' };
  }

  // Tree walker. Items match if their `label` (with mnemonics like '&S' stripped)
  // OR `id` equals the segment (case-insensitive).
  function stripMnemonic(s: string): string {
    return s.replace(/&/g, '');
  }
  function labelMatches(item: { label?: string; id?: string; role?: string }, seg: string): boolean {
    const wanted = seg.toLowerCase();
    if (item.id && String(item.id).toLowerCase() === wanted) return true;
    if (item.label && stripMnemonic(String(item.label)).toLowerCase() === wanted) return true;
    if (item.role && String(item.role).toLowerCase() === wanted) return true;
    return false;
  }

  let cursor: unknown = target.template;
  const matched: string[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    let items: Array<Record<string, unknown>> = [];
    if (Array.isArray(cursor)) {
      items = cursor as Array<Record<string, unknown>>;
    } else if (cursor && typeof cursor === 'object') {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sub = (cursor as any).submenu;
      if (Array.isArray(sub)) items = sub as Array<Record<string, unknown>>;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      else if (Array.isArray((cursor as any).items)) items = (cursor as any).items;
    }
    const found = items.find((it) =>
      labelMatches(it as { label?: string; id?: string; role?: string }, seg),
    );
    if (!found) {
      return {
        ok: false,
        matchedPath: matched,
        clicked: false,
        error: null,
        reason: `segment ${JSON.stringify(seg)} not found at depth ${i}`,
      };
    }
    matched.push(seg);
    cursor = found;
  }

  // cursor is now the matched leaf item.
  const leaf = cursor as { click?: (...args: unknown[]) => unknown };
  if (typeof leaf.click !== 'function') {
    return {
      ok: false,
      matchedPath: matched,
      clicked: false,
      error: null,
      reason: 'matched item has no click handler',
    };
  }
  try {
    // Real Electron passes (menuItem, browserWindow, event). We pass best-effort
    // synthetics — the click handler typically only inspects menuItem if at all.
    leaf.click(leaf, null, {});
    return { ok: true, matchedPath: matched, clicked: true, error: null };
  } catch (err) {
    return {
      ok: true,
      matchedPath: matched,
      clicked: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Main-process: tear down the menu stub. For tests + auto-mode shutdown. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function uninstallMenuStubInMain(_electron: any): { uninstalled: boolean } {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  if (g.__electromcpStubs && g.__electromcpStubs.menu && g.__electromcpStubs.menu.installed) {
    g.__electromcpStubs.menu._restore();
    return { uninstalled: true };
  }
  return { uninstalled: false };
}

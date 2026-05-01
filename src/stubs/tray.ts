// T3.2 — Tray stub installer.
//
// Strategy (revised after spike): `electron.Tray` is exposed via a
// getter-only accessor on the electron module with `configurable: false` —
// the export itself cannot be replaced. However, `Tray.prototype.on` /
// `Tray.prototype.setToolTip` / etc. ARE writable. So we patch the prototype
// methods to:
//   - record listeners attached via .on()/.once() in a per-instance registry
//     keyed by a WeakMap on the Tray instance
//   - track tooltip / context menu / image / destroyed state
//   - leave the native constructor in place so real instances still work
//
// Stored on `globalThis.__electromcpStubs.tray.instances` keyed by an
// auto-incrementing trayId so the MCP `tray_click` tool can look them up.

/**
 * Main-process: install the Tray stub. Idempotent.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function installTrayStubInMain(electron: any): { installed: boolean; alreadyInstalled: boolean } {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  g.__electromcpStubs = g.__electromcpStubs || {};
  if (g.__electromcpStubs.tray && g.__electromcpStubs.tray.installed) {
    return { installed: false, alreadyInstalled: true };
  }
  const Tray = electron.Tray;
  if (typeof Tray !== 'function' || !Tray.prototype) {
    throw new Error('electron.Tray is not a constructor with a prototype — stub install aborted');
  }
  const proto = Tray.prototype;

  type ListenerEntry = { event: string; fn: (...args: unknown[]) => unknown; once: boolean };
  type Record = {
    id: number;
    listeners: ListenerEntry[];
    tooltip: string | null;
    contextMenu: unknown;
    image: unknown;
    destroyed: boolean;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    instance: any;
  };

  const instances: Record[] = [];
  let nextId = 1;
  // Map a Tray instance → its record. WeakMap keeps GC-safe.
  const recordFor = new WeakMap<object, Record>();

  // Stash originals so we can restore.
  const origOn = proto.on;
  const origOnce = proto.once;
  const origRemoveAllListeners = proto.removeAllListeners;
  const origSetToolTip = proto.setToolTip;
  const origSetContextMenu = proto.setContextMenu;
  const origSetImage = proto.setImage;
  const origDestroy = proto.destroy;

  function ensureRecord(self: object): Record {
    let r = recordFor.get(self);
    if (!r) {
      const id = nextId++;
      r = {
        id,
        listeners: [],
        tooltip: null,
        contextMenu: null,
        image: null,
        destroyed: false,
        instance: self,
      };
      recordFor.set(self, r);
      instances.push(r);
      // Tag the instance so `tray_click` can identify it externally.
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (self as any).__electromcpTrayId = id;
      } catch {
        // ignore — record is the source of truth
      }
    }
    return r;
  }

  // Pre-create the registry.
  g.__electromcpStubs.tray = {
    installed: true,
    instances,
    _proto: proto,
    _restore(): void {
      try { proto.on = origOn; } catch { /* ignore */ }
      try { proto.once = origOnce; } catch { /* ignore */ }
      try { proto.removeAllListeners = origRemoveAllListeners; } catch { /* ignore */ }
      try { proto.setToolTip = origSetToolTip; } catch { /* ignore */ }
      try { proto.setContextMenu = origSetContextMenu; } catch { /* ignore */ }
      try { proto.setImage = origSetImage; } catch { /* ignore */ }
      try { proto.destroy = origDestroy; } catch { /* ignore */ }
      g.__electromcpStubs.tray.installed = false;
    },
  };

  // Patch listener APIs. We always also call the original so if the native
  // tray fires a real event the listener still runs.
  proto.on = function (event: string, fn: (...args: unknown[]) => unknown): unknown {
    const r = ensureRecord(this as object);
    r.listeners.push({ event, fn, once: false });
    if (typeof origOn === 'function') {
      try { return origOn.call(this, event, fn); } catch { /* ignore */ }
    }
    return this;
  };

  proto.once = function (event: string, fn: (...args: unknown[]) => unknown): unknown {
    const r = ensureRecord(this as object);
    r.listeners.push({ event, fn, once: true });
    if (typeof origOnce === 'function') {
      try { return origOnce.call(this, event, fn); } catch { /* ignore */ }
    }
    return this;
  };

  proto.removeAllListeners = function (event?: string): unknown {
    const r = ensureRecord(this as object);
    if (event === undefined) r.listeners.length = 0;
    else {
      for (let i = r.listeners.length - 1; i >= 0; i--) {
        if (r.listeners[i].event === event) r.listeners.splice(i, 1);
      }
    }
    if (typeof origRemoveAllListeners === 'function') {
      try { return origRemoveAllListeners.call(this, event); } catch { /* ignore */ }
    }
    return this;
  };

  // Patch state-mutating methods so we can read them back without touching
  // the native handle, AND so they don't actually call into the native code
  // (which can fail on headless CI).
  proto.setToolTip = function (tip: string): void {
    const r = ensureRecord(this as object);
    r.tooltip = String(tip);
    // Call original best-effort so visible behavior matches when display works.
    if (typeof origSetToolTip === 'function') {
      try { origSetToolTip.call(this, tip); } catch { /* ignore */ }
    }
  };

  proto.setContextMenu = function (menu: unknown): void {
    const r = ensureRecord(this as object);
    r.contextMenu = menu;
    if (typeof origSetContextMenu === 'function') {
      try { origSetContextMenu.call(this, menu); } catch { /* ignore */ }
    }
  };

  proto.setImage = function (img: unknown): void {
    const r = ensureRecord(this as object);
    r.image = img;
    if (typeof origSetImage === 'function') {
      try { origSetImage.call(this, img); } catch { /* ignore */ }
    }
  };

  proto.destroy = function (): void {
    const r = ensureRecord(this as object);
    r.destroyed = true;
    if (typeof origDestroy === 'function') {
      try { origDestroy.call(this); } catch { /* ignore */ }
    }
  };

  return { installed: true, alreadyInstalled: false };
}

/**
 * Main-process: synthesise a tray event. trayId 0/undefined → most-recent.
 */
export function clickTrayInMain(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  _electron: any,
  arg: { trayId: number; type: 'click' | 'right-click' | 'double-click' },
): {
  ok: boolean;
  trayId: number;
  event: string;
  fired: number;
  reason?: string;
} {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  const stubs = g.__electromcpStubs;
  if (!stubs || !stubs.tray || !stubs.tray.installed) {
    return { ok: false, trayId: arg.trayId, event: arg.type, fired: 0, reason: 'tray stub not installed' };
  }
  const instances = stubs.tray.instances as Array<{
    id: number;
    listeners: Array<{ event: string; fn: (...a: unknown[]) => unknown; once: boolean }>;
    destroyed: boolean;
  }>;
  const target = arg.trayId
    ? instances.find((i) => i.id === arg.trayId)
    : instances[instances.length - 1];
  if (!target) {
    return { ok: false, trayId: arg.trayId, event: arg.type, fired: 0, reason: `no tray with id=${arg.trayId}` };
  }
  if (target.destroyed) {
    return { ok: false, trayId: target.id, event: arg.type, fired: 0, reason: 'tray destroyed' };
  }

  const evt = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
  const bounds = { x: 0, y: 0, width: 16, height: 16 };
  const matching = target.listeners.filter((l) => l.event === arg.type);
  for (const l of matching) {
    try { l.fn(evt, bounds); } catch { /* swallow */ }
  }
  // Drop once-listeners.
  for (let i = target.listeners.length - 1; i >= 0; i--) {
    if (target.listeners[i].event === arg.type && target.listeners[i].once) {
      target.listeners.splice(i, 1);
    }
  }
  return { ok: true, trayId: target.id, event: arg.type, fired: matching.length };
}

/** Main-process: tear down. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function uninstallTrayStubInMain(_electron: any): { uninstalled: boolean } {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  if (g.__electromcpStubs && g.__electromcpStubs.tray && g.__electromcpStubs.tray.installed) {
    g.__electromcpStubs.tray._restore();
    return { uninstalled: true };
  }
  return { uninstalled: false };
}

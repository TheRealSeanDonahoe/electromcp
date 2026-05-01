// T3.3 — Notification stub installer.
//
// Strategy (revised after spike): `electron.Notification` is exposed via a
// getter-only accessor with `configurable: false` — the export cannot be
// replaced. So we patch `Notification.prototype.show` (and close/on/once)
// to capture the per-instance fields (title/body/silent/icon/etc.) and
// suppress the actual native display.
//
// Since the Notification options are stored as instance properties (n.title,
// n.body, n.silent — set by the C++ constructor), we read them off the
// instance the first time show()/close()/etc. is called. The constructor
// itself stays untouched.
//
// Stored on `globalThis.__electromcpStubs.notification.instances`.

/** Main-process: install. Idempotent. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function installNotificationStubInMain(electron: any): { installed: boolean; alreadyInstalled: boolean } {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  g.__electromcpStubs = g.__electromcpStubs || {};
  if (g.__electromcpStubs.notification && g.__electromcpStubs.notification.installed) {
    return { installed: false, alreadyInstalled: true };
  }
  const Notification = electron.Notification;
  if (typeof Notification !== 'function' || !Notification.prototype) {
    throw new Error('electron.Notification is not a constructor with prototype — stub install aborted');
  }
  const proto = Notification.prototype;

  type NotifRecord = {
    id: number;
    title: string | null;
    body: string | null;
    silent: boolean;
    icon: unknown;
    subtitle: string | null;
    shown: boolean;
    closed: boolean;
    createdAt: number;
    listeners: Array<{ event: string; fn: (...a: unknown[]) => unknown }>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    instance: any;
  };

  const instances: NotifRecord[] = [];
  let nextId = 1;
  const recordFor = new WeakMap<object, NotifRecord>();

  const origShow = proto.show;
  const origClose = proto.close;
  const origOn = proto.on;
  const origOnce = proto.once;

  function ensureRecord(self: object): NotifRecord {
    let r = recordFor.get(self);
    if (!r) {
      const id = nextId++;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sf = self as any;
      r = {
        id,
        title: typeof sf.title === 'string' ? sf.title : null,
        body: typeof sf.body === 'string' ? sf.body : null,
        silent: !!sf.silent,
        icon: sf.icon ?? null,
        subtitle: typeof sf.subtitle === 'string' ? sf.subtitle : null,
        shown: false,
        closed: false,
        createdAt: Date.now(),
        listeners: [],
        instance: self,
      };
      recordFor.set(self, r);
      instances.push(r);
      try {
        sf.__electromcpNotificationId = id;
      } catch { /* ignore */ }
    }
    return r;
  }

  g.__electromcpStubs.notification = {
    installed: true,
    instances,
    _proto: proto,
    _restore(): void {
      try { proto.show = origShow; } catch { /* ignore */ }
      try { proto.close = origClose; } catch { /* ignore */ }
      try { proto.on = origOn; } catch { /* ignore */ }
      try { proto.once = origOnce; } catch { /* ignore */ }
      g.__electromcpStubs.notification.installed = false;
    },
  };

  // show() — record + DON'T call native (avoids macOS Notification Center
  // pollution + spurious failures on headless CI).
  proto.show = function (): void {
    const r = ensureRecord(this as object);
    r.shown = true;
    // We deliberately suppress the native display. If the host needs to
    // pass-through we could call origShow.call(this) here, but the brief
    // is explicit: skip native display in stub mode.
  };

  proto.close = function (): void {
    const r = ensureRecord(this as object);
    r.closed = true;
    if (typeof origClose === 'function') {
      try { origClose.call(this); } catch { /* ignore */ }
    }
  };

  proto.on = function (event: string, fn: (...a: unknown[]) => unknown): unknown {
    const r = ensureRecord(this as object);
    r.listeners.push({ event, fn });
    if (typeof origOn === 'function') {
      try { return origOn.call(this, event, fn); } catch { /* ignore */ }
    }
    return this;
  };

  proto.once = function (event: string, fn: (...a: unknown[]) => unknown): unknown {
    const r = ensureRecord(this as object);
    r.listeners.push({ event, fn });
    if (typeof origOnce === 'function') {
      try { return origOnce.call(this, event, fn); } catch { /* ignore */ }
    }
    return this;
  };

  return { installed: true, alreadyInstalled: false };
}

/**
 * Main-process: assert the registry contains a notification matching the
 * provided fields (substring match on title/body, exact id match if given).
 */
export function assertNotificationInMain(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  _electron: any,
  arg: { title?: string; body?: string; instanceId?: number },
): {
  ok: boolean;
  matchCount: number;
  total: number;
  matches: Array<{ id: number; title: string | null; body: string | null; shown: boolean }>;
  reason?: string;
} {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  const stubs = g.__electromcpStubs;
  if (!stubs || !stubs.notification || !stubs.notification.installed) {
    return { ok: false, matchCount: 0, total: 0, matches: [], reason: 'notification stub not installed' };
  }
  const all = stubs.notification.instances as Array<{
    id: number;
    title: string | null;
    body: string | null;
    shown: boolean;
  }>;
  const matches = all.filter((n) => {
    if (arg.instanceId !== undefined && n.id !== arg.instanceId) return false;
    if (arg.title !== undefined) {
      if (!n.title || !n.title.includes(arg.title)) return false;
    }
    if (arg.body !== undefined) {
      if (!n.body || !n.body.includes(arg.body)) return false;
    }
    return true;
  });
  return {
    ok: matches.length > 0,
    matchCount: matches.length,
    total: all.length,
    matches: matches.map((m) => ({ id: m.id, title: m.title, body: m.body, shown: m.shown })),
  };
}

/** Main-process: tear down. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function uninstallNotificationStubInMain(_electron: any): { uninstalled: boolean } {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  if (g.__electromcpStubs && g.__electromcpStubs.notification && g.__electromcpStubs.notification.installed) {
    g.__electromcpStubs.notification._restore();
    return { uninstalled: true };
  }
  return { uninstalled: false };
}

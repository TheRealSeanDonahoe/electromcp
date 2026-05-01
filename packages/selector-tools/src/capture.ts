// T7.0 — capture.ts
//
// Walk a running Electron app's accessibility tree at named "states" (caller
// drives the app to each state) and emit a selector catalog JSON.
//
// The capture is intentionally a11y-first per the brief's selector strategy
// (data-qa > role+name > css). Each captured node has a fallback chain so
// recipe tools can degrade gracefully when the primary selector breaks.
//
// Live integration testing requires a running Electron fixture and is
// deferred to W7 recipe tests (see test/capture.test.js.skip).

export type SelectorPriority = 'data-qa' | 'role-name' | 'css';

export type CapturedSelector = {
  /** Stable human-readable name for this element (e.g. "send_button"). */
  name: string;
  /** Strategy used for the primary value. */
  priority: SelectorPriority;
  /** The selector string itself. */
  value: string;
  /** Ordered fallback selectors (highest-priority first). */
  fallbackChain: Array<{ priority: SelectorPriority; value: string }>;
};

export type StateCapture = {
  selectors: CapturedSelector[];
};

export type SelectorCatalog = {
  version: string;
  capturedAt: string; // ISO-8601 UTC
  states: Record<string, StateCapture>;
};

// Minimal structural types for the a11y snapshot returned by Playwright's
// `accessibility.snapshot()`. We only depend on the fields we actually read,
// so this stays compatible across Playwright versions.
export type A11yNode = {
  role?: string;
  name?: string;
  value?: string;
  children?: A11yNode[];
  // Some snapshots expose `attributes` (custom data-* etc.) — capture if present.
  attributes?: Record<string, string | undefined>;
  // Some snapshots include `selector` strings; otherwise we synthesize one.
  selector?: string;
};

// The capture API wants only the surface it actually uses. Caller passes a
// Playwright ElectronApplication or anything that exposes `firstWindow()`
// returning a Page-like object with `accessibility.snapshot()`.
export type SnapshotSource = {
  firstWindow(): Promise<{
    accessibility: { snapshot(): Promise<A11yNode | null> };
  }>;
};

export type CaptureStateFn = (page: unknown) => Promise<void>;

export type CaptureOptions = {
  electronApp: SnapshotSource;
  /** Map of state name → driver fn that puts the app in that state. */
  states: Record<string, CaptureStateFn>;
  /** App version (e.g. "4.39.0"); embedded into the catalog. */
  version: string;
  /** Optional now-clock for reproducible tests. */
  now?: () => Date;
};

/**
 * Walk a tree and emit one CapturedSelector per "interesting" node.
 *
 * Interesting = has a role+name OR a `data-qa` attribute. We skip
 * decorative containers (groups, generics with no name) to keep the catalog
 * focused on actionable selectors.
 */
export function walkA11yTree(root: A11yNode | null): CapturedSelector[] {
  if (!root) return [];
  const out: CapturedSelector[] = [];
  const stack: A11yNode[] = [root];
  let counter = 0;

  while (stack.length) {
    const node = stack.pop()!;
    const dataQa = node.attributes?.['data-qa'];
    const role = node.role;
    const name = node.name;

    if (dataQa || (role && name)) {
      const fallbackChain: CapturedSelector['fallbackChain'] = [];

      let primary: { priority: SelectorPriority; value: string };
      if (dataQa) {
        primary = { priority: 'data-qa', value: `[data-qa="${dataQa}"]` };
        if (role && name) {
          fallbackChain.push({ priority: 'role-name', value: `role=${role}[name="${escapeName(name)}"]` });
        }
      } else {
        primary = {
          priority: 'role-name',
          value: `role=${role}[name="${escapeName(name!)}"]`,
        };
      }

      if (node.selector) {
        fallbackChain.push({ priority: 'css', value: node.selector });
      }

      const key =
        dataQa ??
        (name ? slug(name) : `${role ?? 'node'}-${counter}`);
      counter += 1;

      out.push({
        name: key,
        priority: primary.priority,
        value: primary.value,
        fallbackChain,
      });
    }

    if (node.children) {
      for (const child of node.children) stack.push(child);
    }
  }

  return out;
}

function escapeName(s: string): string {
  return s.replace(/"/g, '\\"');
}

function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

/**
 * Drive the app through each state and capture an a11y snapshot at each.
 * Returns the full catalog ready to be JSON.stringify'd to disk.
 */
export async function captureSelectors(opts: CaptureOptions): Promise<SelectorCatalog> {
  const states: Record<string, StateCapture> = {};

  for (const [stateName, driver] of Object.entries(opts.states)) {
    const window = await opts.electronApp.firstWindow();
    await driver(window);
    const snapshot = await window.accessibility.snapshot();
    states[stateName] = { selectors: walkA11yTree(snapshot) };
  }

  return {
    version: opts.version,
    capturedAt: (opts.now ? opts.now() : new Date()).toISOString(),
    states,
  };
}

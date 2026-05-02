// Shared types for the Slack recipe.
//
// We re-export `AuthScope` from the recipe template so callers don't have to
// reach into a second package just to write down their allowlist. The page
// shape is structural — anything Playwright-shaped (a `Page` or our own mock)
// satisfies it. This keeps tests honest without dragging Playwright types
// into the package's compile graph.

// AuthScope types come from our local security-bridge — see that file's
// header for why we don't import them from `electromcp` directly. Mirrors
// the bridge pattern used by `@electromcp/recipes-template`.
export type { AuthScope, AuthScopeAction } from './security-bridge.js';

/**
 * Minimal duck-typed Locator. Slack tools only use `click`, `fill`,
 * `waitForSelector` and a few read methods, so we model just those — both to
 * keep the type surface small and to make jest mocks tractable.
 */
export type SlackLocator = {
  click(): Promise<void>;
  fill(value: string): Promise<void>;
  waitFor?(opts?: { timeout?: number }): Promise<void>;
};

/** Minimal duck-typed Page. Matches the subset Playwright's `Page` exposes. */
export type SlackPage = {
  locator(selector: string): SlackLocator;
  click(selector: string): Promise<void>;
  fill(selector: string, value: string): Promise<void>;
  waitForSelector(selector: string, opts?: { timeout?: number }): Promise<unknown>;
  /** Used by read-channel + search to scrape lists of structured rows. */
  $$eval<T>(
    selector: string,
    fn: (els: Element[], ...args: unknown[]) => T,
    ...args: unknown[]
  ): Promise<T>;
  evaluate?<T>(fn: (...args: unknown[]) => T, ...args: unknown[]): Promise<T>;
};

/**
 * The bit of an `ElectronApplication` we actually need. Tests pass a stub
 * with `firstWindow()` returning a SlackPage mock; production passes the
 * real Playwright `ElectronApplication` and structural typing accepts it.
 */
export type SlackElectronApp = {
  firstWindow(): Promise<SlackPage>;
};

export type SlackMessage = {
  user: string;
  text: string;
  ts: string;
};

export type SlackSearchHit = {
  channel: string;
  user: string;
  text: string;
  ts: string;
};

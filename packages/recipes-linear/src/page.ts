// Minimal page surface the Linear tools depend on. Defined as a structural
// type so tests can pass plain mock objects (no Playwright at test time) and
// production callers can pass a real Playwright `Page` (its API is a superset).
//
// We intentionally only declare the methods these four tools actually use.
// Adding to this surface should be a deliberate choice — every method here
// becomes a thing every test mock has to implement.

export type LinearLocator = {
  click(): Promise<void>;
  fill(value: string): Promise<void>;
  press(key: string): Promise<void>;
  /** Read text content of this single element. */
  textContent(): Promise<string | null>;
  /** Read a DOM attribute (e.g. data-id) off this single element. */
  getAttribute(name: string): Promise<string | null>;
  /** Resolve to an array of matching elements. */
  all(): Promise<LinearLocator[]>;
  /** Scoped locator (used to find children inside an issue list item). */
  locator(selector: string): LinearLocator;
};

export type LinearPage = {
  locator(selector: string): LinearLocator;
  /** Top-level keypress (Cmd+Enter to submit a comment, etc.). */
  keyboard: { press(key: string): Promise<void> };
};

export type LinearElectronApp = {
  firstWindow(): Promise<LinearPage>;
};

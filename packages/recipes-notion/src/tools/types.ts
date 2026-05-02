// Minimal page surface used by the tool handlers. Tests inject mocks; live
// callers pass a Playwright `Page` (it satisfies this shape structurally).
//
// We intentionally type the bare minimum so the tools stay decoupled from
// any Playwright version drift.

export type LocatorLike = {
  fill?: (text: string) => Promise<void>;
  click?: () => Promise<void>;
  type?: (text: string) => Promise<void>;
  textContent?: () => Promise<string | null>;
  innerText?: () => Promise<string>;
  count?: () => Promise<number>;
  all?: () => Promise<LocatorLike[]>;
};

export type PageLike = {
  locator: (selector: string) => LocatorLike;
  keyboard?: { press: (key: string) => Promise<void> };
};

export type ElectronAppLike = {
  firstWindow(): Promise<PageLike>;
};

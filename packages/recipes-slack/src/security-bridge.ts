// Local bridge to the root project's compiled security barrel.
//
// See packages/recipes-template/src/security-bridge.ts for the full
// rationale. Short version: the root `electromcp` package ships JS only
// and the registry copy in `node_modules/electromcp` pre-dates the
// security module, so we reach into `<repo>/build/security` via a
// relative import and declare the surface manually.
//
// Runtime path math: from `packages/recipes-slack/dist/security-bridge.js`
// the literal three-`..` segments resolve to `<repo>/build/security/index.js`,
// matching the layout the recipes-template package expects.
//
// We only import the *types* we need to express the recipe's public surface
// (`AuthScope`, `AuthScopeAction`). The runtime behaviour all flows through
// `@electromcp/recipes-template`'s own `runTool` — we never call assertScope
// or audit directly from this package.

export type AuthScopeTargets = {
  workspaces?: string[];
  channels?: string[];
  accounts?: string[];
};

export type AuthScope = {
  allow: AuthScopeTargets;
  deny?: AuthScopeTargets;
};

export type AuthScopeAction = {
  workspace?: string;
  channel?: string;
  account?: string;
};

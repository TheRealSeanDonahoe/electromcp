// Bridge to the root project's compiled security barrel.
//
// Mirrors packages/recipes-template/src/security-bridge.ts. The root
// `electromcp` package ships JS only (no `.d.ts`), so we declare the
// AuthScope/AuthScopeAction types locally for downstream type safety.
//
// Runtime path math: from `packages/recipes-discord/dist/security-bridge.js`
// the literal three-`..` segments resolve to `<repo>/build/security/index.js`.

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

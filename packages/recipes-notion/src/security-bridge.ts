// Local type bridge — re-declares the small subset of security types we
// need from the root `electromcp` package. We mirror the pattern used in
// `packages/recipes-template/src/security-bridge.ts`: the registry copy of
// `electromcp` is stale and ships no `.d.ts`, so we declare the surface we
// touch here. No runtime import — recipes-notion never calls security
// functions directly; it delegates to the recipe template's runTool.

export type AuthScopeTargets = {
  workspaces?: string[];
  channels?: string[];
  accounts?: string[];
};

export type AuthScope = {
  allow: AuthScopeTargets;
  deny?: AuthScopeTargets;
};

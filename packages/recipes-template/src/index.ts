// @electromcp/recipes-template — T7.1
//
// Reusable factory for recipe packages. Each recipe (e.g. `@electromcp/recipes-slack`)
// calls `createRecipe(config)` once at boot to receive a `runTool` wrapper that
// applies the full security posture from the brief on every tool invocation:
//   1. assertScope — refuse out-of-allowlist actions.
//   2. requireWrite — block writes when in readonly mode.
//   3. handler() — caller-provided side-effect.
//   4. redactObject — strip PII from results unless `pii: 'allow'`.
//   5. audit — append a JSONL record to ~/.electromcp/audit.log.
//
// Selectors are loaded once, eagerly, via `loadSelectors` so a missing version
// pin fails at recipe construction (loud) rather than mid-flight (silent).

// Security primitives reach us through the local bridge module — see
// security-bridge.ts for the rationale (registry-vs-local dep mismatch +
// missing root .d.ts files).
import {
  assertScope,
  audit,
  redactObject,
  ReadonlyModeError,
  type AuthScope,
  type AuthScopeAction,
} from './security-bridge.js';
import { loadSelectors, type LoadedSelectors } from '@electromcp/selector-tools';

export type RecipeMode = 'readonly' | 'write';
export type PiiPolicy = 'redact' | 'allow';
export type SelectorStrategy = 'a11y' | 'css' | 'a11y+css' | 'a11y+css+vision';

export type RecipeConfig = {
  /** Recipe identifier — written to audit log entries. */
  appName: string;
  /** Running app version, e.g. result of Slack's `app.getVersion()`. */
  appVersion: string;
  /** Directory containing `selectors.<version>.json` files. */
  selectorsDir: string;
  /** auth_scope allowlist — every tool call must pass `assertScope`. */
  scope: AuthScope;
  /** Default `'readonly'` — write tools throw unless explicitly `'write'`. */
  mode?: RecipeMode;
  /** Default `'redact'` — set `'allow'` only with explicit user consent. */
  pii?: PiiPolicy;
  /** Default `'a11y+css'` per brief; `'a11y+css+vision'` opt-in only. */
  selectorStrategy?: SelectorStrategy;
};

export type RunToolOptions<T> = {
  /** Tool name (e.g. `slack_send_message`). Must include the verb so isWriteTool can match. */
  name: string;
  /** Per-tool override of the write classification (recipe authors know best). */
  isWrite?: boolean;
  /** Args object — also forwarded to assertScope so workspace/channel/account flow through. */
  args: AuthScopeAction & Record<string, unknown>;
  /** The actual side-effecting work. Called only after scope+mode pass. */
  handler: () => Promise<T>;
};

export type Recipe = {
  selectors: LoadedSelectors;
  config: Required<Omit<RecipeConfig, 'mode' | 'pii' | 'selectorStrategy'>> & {
    mode: RecipeMode;
    pii: PiiPolicy;
    selectorStrategy: SelectorStrategy;
  };
  runTool: <T>(opts: RunToolOptions<T>) => Promise<T>;
};

/**
 * Local readonly check. We define this inline rather than import
 * `requireWrite` from the security module because the recipe template needs
 * to drive off the recipe-level `mode` setting, not the global env var.
 * (The security module's `assertWriteAllowed` is env-bound.)
 */
function blockWriteIfReadonly(toolName: string, mode: RecipeMode, isWrite: boolean): void {
  if (!isWrite) return;
  if (mode === 'write') return;
  throw new ReadonlyModeError(toolName);
}

/** Pick the action subset of args (workspace/channel/account) for assertScope. */
function pickAction(args: AuthScopeAction & Record<string, unknown>): AuthScopeAction {
  const out: AuthScopeAction = {};
  if (typeof args.workspace === 'string') out.workspace = args.workspace;
  if (typeof args.channel === 'string') out.channel = args.channel;
  if (typeof args.account === 'string') out.account = args.account;
  return out;
}

function summarizeReturn(value: unknown): string {
  if (value == null) return String(value);
  if (typeof value === 'string') return value.length > 80 ? `${value.slice(0, 77)}...` : value;
  if (typeof value === 'object') {
    try {
      const json = JSON.stringify(value);
      return json.length > 120 ? `${json.slice(0, 117)}...` : json;
    } catch {
      return '[unserializable]';
    }
  }
  return String(value);
}

export function createRecipe(config: RecipeConfig): Recipe {
  const mode: RecipeMode = config.mode ?? 'readonly';
  const pii: PiiPolicy = config.pii ?? 'redact';
  const selectorStrategy: SelectorStrategy = config.selectorStrategy ?? 'a11y+css';

  // Load eagerly. SelectorVersionMismatch surfaces at construction.
  const selectors = loadSelectors({
    packageDir: config.selectorsDir,
    appVersion: config.appVersion,
  });

  const resolved: Recipe['config'] = {
    appName: config.appName,
    appVersion: config.appVersion,
    selectorsDir: config.selectorsDir,
    scope: config.scope,
    mode,
    pii,
    selectorStrategy,
  };

  const runTool = async <T>(opts: RunToolOptions<T>): Promise<T> => {
    // (1) Scope guard — blocks out-of-allowlist actions.
    assertScope({ scope: config.scope, action: pickAction(opts.args) });

    // (2) Mode guard — blocks writes when readonly.
    blockWriteIfReadonly(opts.name, mode, opts.isWrite === true);

    // (3) Side-effect.
    const result = await opts.handler();

    // (4) PII redaction (default-on).
    const safeResult =
      pii === 'allow' ? result : (redactObject(result) as T);

    // (5) Audit log — args + return summary, with PII filtered. Failures
    // here propagate (durability matters for forensics; see audit-log.ts).
    audit({
      recipe: config.appName,
      tool: opts.name,
      args: redactObject(opts.args),
      returnSummary: summarizeReturn(safeResult),
      scope: config.scope,
    });

    return safeResult;
  };

  return { selectors, config: resolved, runTool };
}

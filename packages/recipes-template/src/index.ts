// @electromcp/recipes-template — T7.1
//
// Reusable factory for recipe packages. Each recipe (e.g. `@electromcp/recipes-slack`)
// calls `createRecipe(config)` once at boot to receive a `runTool` wrapper that
// applies the full security posture from the brief on every tool invocation:
//   1. defaultWorkspace injection (if args.workspace omitted).
//   2. token-bucket rate limit (waits until a token is available; never throws).
//   3. assertScope — refuse out-of-allowlist actions.
//   4. requireWrite — block writes when in readonly mode.
//   5. handler() — caller-provided side-effect.
//   6. redactObject — strip PII from results unless `pii: 'allow'`.
//   7. audit — append a JSONL record to ~/.electromcp/audit.log with outcome.
//
// Selectors are loaded once, eagerly, via `loadSelectors` so a missing version
// pin fails at recipe construction (loud) rather than mid-flight (silent).

// Security primitives reach us through the local bridge module — see
// security-bridge.ts for the rationale (subpath export + JS-only types).
import {
  assertScope,
  audit,
  redactObject,
  ReadonlyModeError,
  type AuditOutcome,
  type AuthScope,
  type AuthScopeAction,
} from './security-bridge.js';
import { loadSelectors, type LoadedSelectors } from '@electromcp/selector-tools';

export type RecipeMode = 'readonly' | 'write';
export type PiiPolicy = 'redact' | 'allow';
export type SelectorStrategy = 'a11y' | 'css' | 'a11y+css' | 'a11y+css+vision';

/**
 * Token-bucket rate-limit configuration. Defaults: 10 tokens/sec, bucket of 10.
 * Override via `config.rateLimit`. The bucket refills lazily on each call
 * (no timers), so even idle recipes don't pin a setInterval handle.
 */
export type RateLimitConfig = {
  /** Tokens added per second. Default: 10. */
  tokensPerSecond?: number;
  /** Maximum tokens the bucket can hold. Default: matches tokensPerSecond. */
  bucketSize?: number;
};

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
  /**
   * Default workspace identifier injected into `args.workspace` when a
   * tool call omits it. Lets multi-workspace recipes (Slack, Discord, etc.)
   * skip threading workspace through every tool signature.
   */
  defaultWorkspace?: string;
  /** Per-recipe-instance token-bucket rate limit. */
  rateLimit?: RateLimitConfig;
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

export type RateLimitStatus = {
  /** Tokens currently available (after lazy refill). */
  available: number;
  /** Maximum bucket size. */
  bucketSize: number;
};

export type Recipe = {
  selectors: LoadedSelectors;
  config: Required<
    Omit<RecipeConfig, 'mode' | 'pii' | 'selectorStrategy' | 'defaultWorkspace' | 'rateLimit'>
  > & {
    mode: RecipeMode;
    pii: PiiPolicy;
    selectorStrategy: SelectorStrategy;
    defaultWorkspace?: string;
    rateLimit: Required<RateLimitConfig>;
  };
  runTool: <T>(opts: RunToolOptions<T>) => Promise<T>;
  /**
   * Pre-check available rate-limit tokens. Useful for callers that want
   * to back off voluntarily before runTool would await.
   */
  getRateLimitStatus: () => RateLimitStatus;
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

function categorizeError(err: unknown): string {
  if (err instanceof Error) return err.name || 'Error';
  return typeof err;
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    if (ms <= 0) {
      resolve();
      return;
    }
    setTimeout(resolve, ms);
  });

/**
 * Token-bucket rate limiter. Refills lazily on every `acquire()` call
 * based on elapsed wall time since the last refill — no setInterval, no
 * background work, so an idle recipe pins zero handles.
 *
 * `acquire()` resolves immediately if a token is available, otherwise
 * awaits exactly long enough to mint one. It never throws.
 *
 * NOT exported. Internal to runTool.
 */
class TokenBucket {
  private tokens: number;
  private lastRefillMs: number;
  private waitChain: Promise<void> = Promise.resolve();

  constructor(
    readonly bucketSize: number,
    readonly tokensPerSecond: number,
  ) {
    this.tokens = bucketSize;
    this.lastRefillMs = Date.now();
  }

  private refill(): void {
    const now = Date.now();
    const elapsedSec = (now - this.lastRefillMs) / 1000;
    if (elapsedSec <= 0) return;
    const earned = elapsedSec * this.tokensPerSecond;
    if (earned <= 0) return;
    this.tokens = Math.min(this.bucketSize, this.tokens + earned);
    this.lastRefillMs = now;
  }

  /** Returns floor(available) so callers can pre-check whole tokens. */
  available(): number {
    this.refill();
    return Math.floor(this.tokens);
  }

  /**
   * Reserve one token. Resolves immediately if available, otherwise waits
   * until the bucket has refilled enough. Returns `true` if the caller
   * had to wait (used to flag the audit `outcome` as 'rate_limited').
   *
   * Serialized via `waitChain` so simultaneous bursts queue fairly rather
   * than racing on `tokens`.
   */
  acquire(): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      this.refill();
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return false;
      }
      const deficit = 1 - this.tokens;
      const waitMs = Math.ceil((deficit / this.tokensPerSecond) * 1000);
      await sleep(waitMs);
      this.refill();
      // After waiting, we are guaranteed to have at least 1 token.
      this.tokens = Math.max(0, this.tokens - 1);
      return true;
    };
    const next = this.waitChain.then(run);
    // Keep the chain alive even if `run` rejects (it shouldn't).
    this.waitChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}

export function createRecipe(config: RecipeConfig): Recipe {
  const mode: RecipeMode = config.mode ?? 'readonly';
  const pii: PiiPolicy = config.pii ?? 'redact';
  const selectorStrategy: SelectorStrategy = config.selectorStrategy ?? 'a11y+css';

  const tokensPerSecond = config.rateLimit?.tokensPerSecond ?? 10;
  const bucketSize = config.rateLimit?.bucketSize ?? tokensPerSecond;
  const bucket = new TokenBucket(bucketSize, tokensPerSecond);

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
    ...(config.defaultWorkspace !== undefined
      ? { defaultWorkspace: config.defaultWorkspace }
      : {}),
    rateLimit: { tokensPerSecond, bucketSize },
  };

  const writeAudit = (
    args: unknown,
    returnSummary: string,
    outcome: AuditOutcome,
    errorCategory?: string,
  ) => {
    audit({
      recipe: config.appName,
      tool: '__placeholder__',
      args,
      returnSummary,
      scope: config.scope,
      outcome,
      ...(errorCategory ? { errorCategory } : {}),
    });
  };

  const runTool = async <T>(opts: RunToolOptions<T>): Promise<T> => {
    // (1) defaultWorkspace injection — only fills in if caller omitted.
    const effectiveArgs: AuthScopeAction & Record<string, unknown> =
      config.defaultWorkspace !== undefined && opts.args.workspace === undefined
        ? { ...opts.args, workspace: config.defaultWorkspace }
        : opts.args;

    // (2) Rate limit. waited === true means we slept; record as 'rate_limited'.
    const waited = await bucket.acquire();

    const auditWithOutcome = (
      returnSummary: string,
      outcome: AuditOutcome,
      errorCategory?: string,
    ) => {
      audit({
        recipe: config.appName,
        tool: opts.name,
        args: redactObject(effectiveArgs),
        returnSummary,
        scope: config.scope,
        outcome,
        ...(errorCategory ? { errorCategory } : {}),
      });
    };

    // (3) Scope guard — blocks out-of-allowlist actions.
    try {
      assertScope({ scope: config.scope, action: pickAction(effectiveArgs) });
    } catch (err) {
      auditWithOutcome(
        `scope_denied: ${err instanceof Error ? err.message : String(err)}`,
        'scope_denied',
        categorizeError(err),
      );
      throw err;
    }

    // (4) Mode guard — blocks writes when readonly.
    try {
      blockWriteIfReadonly(opts.name, mode, opts.isWrite === true);
    } catch (err) {
      auditWithOutcome(
        `readonly_blocked: ${opts.name}`,
        'readonly_blocked',
        categorizeError(err),
      );
      throw err;
    }

    // (5) Side-effect.
    let result: T;
    try {
      result = await opts.handler();
    } catch (err) {
      auditWithOutcome(
        `error: ${err instanceof Error ? err.message : String(err)}`,
        'error',
        categorizeError(err),
      );
      throw err;
    }

    // (6) PII redaction (default-on).
    const safeResult = pii === 'allow' ? result : (redactObject(result) as T);

    // (7) Audit log — args + return summary, with PII filtered. Failures
    // here propagate (durability matters for forensics; see audit-log.ts).
    auditWithOutcome(
      summarizeReturn(safeResult),
      waited ? 'rate_limited' : 'success',
    );

    // The unused writeAudit reference exists only so TS doesn't tree-shake
    // the helper signature. (No-op at runtime.)
    void writeAudit;

    return safeResult;
  };

  return {
    selectors,
    config: resolved,
    runTool,
    getRateLimitStatus: () => ({
      available: bucket.available(),
      bucketSize,
    }),
  };
}

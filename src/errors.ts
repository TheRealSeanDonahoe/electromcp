export type ErrorCategory =
  | 'connection'
  | 'not_connected'
  | 'timeout'
  | 'element_not_found'
  | 'evaluate_failed'
  | 'permission_denied'
  | 'test_failed'
  | 'app_crashed'
  | 'invalid_input'
  | 'launch_resolution_failed'
  | 'main_eval_failed'
  | 'unknown';

const HINTS: Record<ErrorCategory, string> = {
  connection: 'Ensure the Electron app is running with --remote-debugging-port set, or use app_launch to start it.',
  not_connected: 'Call app_connect or app_launch before using this tool.',
  timeout: 'The selector or operation timed out. Check that the element exists and the app is responsive.',
  element_not_found: 'No element matched the selector. Verify the selector using screenshot or get_dom.',
  evaluate_failed:
    'JS evaluation failed. In Electron 27+, GC changes can cause evaluate() to fail on unreachable references — retry or simplify the expression.',
  permission_denied: 'Set ALLOW_MAIN_EVAL=1 in your environment to enable evaluate_main.',
  test_failed: 'The test runner exited with a non-zero code. Check the raw output for failure details.',
  app_crashed: 'The renderer process crashed. Relaunch the app and check for memory or IPC errors.',
  invalid_input: 'A tool argument is missing or invalid. Check the tool schema and retry.',
  launch_resolution_failed:
    'app_launch could not auto-resolve an Electron binary. See the structured attempts list and the suggested compile command.',
  main_eval_failed:
    'Main-process evaluate failed — the Electron main process may have died or the eval channel is torn down.',
  unknown: 'An unexpected error occurred. Check the telemetry log for details.',
};

export class ClassifiedError extends Error {
  readonly category: ErrorCategory;
  readonly hint: string;
  readonly cause?: unknown;

  constructor(category: ErrorCategory, message: string, cause?: unknown) {
    super(message);
    this.name = 'ClassifiedError';
    this.category = category;
    this.hint = HINTS[category];
    this.cause = cause;
  }

  toJSON() {
    return {
      name: this.name,
      category: this.category,
      message: this.message,
      hint: this.hint,
    };
  }

  toErrorPayload() {
    return {
      error: this.category,
      message: this.message,
      hint: this.hint,
    };
  }
}

/**
 * Reason codes for a single resolution attempt.
 *
 * - FILE_NOT_FOUND        — expected file (e.g. package.json, built binary) does not exist
 * - NOT_EXECUTABLE        — file exists but lacks the executable bit
 * - PERMISSION_DENIED     — filesystem refused access (EACCES / EPERM)
 * - IS_DIRECTORY          — path resolved to a directory where a file was required
 * - NO_FORGE_CONFIG       — no @electron-forge/* deps and no forge.config.{js,ts,mjs,cjs}
 * - NO_BUILDER_CONFIG     — no electron-builder dep / build field / electron-builder.{yml,json,...}
 * - NO_VITE_CONFIG        — no electron-vite dep and no electron.vite.config.{js,ts,mjs,cjs}
 * - NO_QUASAR_CONFIG      — no @quasar/app-{vite,webpack} dep and no quasar.config.{js,ts,cjs,mjs}
 * - NO_PACKAGE_MAIN       — package.json present but no `main` field and main.js does not exist
 * - MAIN_FILE_NOT_FOUND   — package.json#main set but the referenced file does not exist
 * - NO_PACKAGE_JSON       — no package.json found at the resolution root
 * - NO_ELECTRON_BIN       — node_modules/.bin/electron does not exist
 */
export type LaunchAttemptReason =
  | 'FILE_NOT_FOUND'
  | 'NOT_EXECUTABLE'
  | 'PERMISSION_DENIED'
  | 'IS_DIRECTORY'
  | 'NO_FORGE_CONFIG'
  | 'NO_BUILDER_CONFIG'
  | 'NO_VITE_CONFIG'
  | 'NO_QUASAR_CONFIG'
  | 'NO_PACKAGE_MAIN'
  | 'MAIN_FILE_NOT_FOUND'
  | 'NO_PACKAGE_JSON'
  | 'NO_ELECTRON_BIN'
  | 'OTHER';

export type LaunchResolutionStep =
  | 'explicit-binary'
  | 'explicit-entry-point'
  | 'package.json'
  | 'electron-forge'
  | 'electron-forge-6'
  | 'electron-builder'
  | 'electron-vite'
  | 'quasar'
  | 'raw-dev'
  | 'package.json#main';

export interface LaunchAttempt {
  /** Which resolution strategy this attempt belongs to. */
  step: LaunchResolutionStep;
  /** The path inspected, if applicable. */
  path?: string;
  /** Coarse machine-readable reason for the failure. */
  reason: LaunchAttemptReason;
  /** Human-readable detail. Never includes a stack trace. */
  detail: string;
}

export type LaunchSuggestion =
  | { kind: 'forge'; command: string; explanation: string }
  | { kind: 'builder'; command: string; explanation: string }
  | { kind: 'vite'; command: string; explanation: string }
  | { kind: 'quasar'; command: string; explanation: string }
  | { kind: 'install-electron'; command: string; explanation: string }
  | { kind: 'fix-main'; command: string; explanation: string }
  | { kind: 'create-package-json'; command: string; explanation: string };

export interface LaunchResolutionContext {
  /** The working directory we tried to resolve from. */
  cwd: string;
  /** True if we found `@electron-forge/*` deps or a `forge.config.*`. */
  forgeDetected: boolean;
  /** True if we found `electron-builder` dep, `build` field, or `electron-builder.*` config. */
  builderDetected: boolean;
  /** True if we found `electron-vite` dep + `electron.vite.config.*` config. */
  viteDetected?: boolean;
  /** True if we found `@quasar/app-*` dep + `quasar.config.*` config. */
  quasarDetected?: boolean;
  /** True if `package.json` was readable. */
  packageJsonFound: boolean;
}

/**
 * Structured failure thrown by `resolveExecutablePath()` when every resolution
 * strategy fails. Extends `ClassifiedError` with `category='launch_resolution_failed'`
 * so MCP-layer error handlers route it consistently.
 *
 * Carries:
 *   - `attempts`   — every path tried, in order, with a coarse reason code + detail
 *   - `suggestion` — a tailored compile/install command based on what was detected
 *   - `context`    — what we did/didn't find (forge config? builder config? package.json?)
 *
 * `toString()` renders a developer-facing message in WDIO `SevereServiceError`
 * spirit: numbered attempts, reason codes, actionable next step.
 *
 * Stack traces from underlying causes are kept on `this.cause`; they are never
 * included in the user-facing message body (noise hurts more than it helps when
 * a confused user is trying to figure out why their app didn't launch).
 */
export class LaunchResolutionError extends ClassifiedError {
  readonly attempts: ReadonlyArray<LaunchAttempt>;
  readonly suggestion: LaunchSuggestion;
  readonly context: LaunchResolutionContext;

  constructor(args: {
    attempts: LaunchAttempt[];
    suggestion: LaunchSuggestion;
    context: LaunchResolutionContext;
    cause?: unknown;
  }) {
    const headline = `Could not auto-resolve Electron binary for ${args.context.cwd} (tried ${args.attempts.length} ${args.attempts.length === 1 ? 'strategy' : 'strategies'}).`;
    super('launch_resolution_failed', headline, args.cause);
    this.name = 'LaunchResolutionError';
    this.attempts = Object.freeze(args.attempts.slice());
    this.suggestion = args.suggestion;
    this.context = args.context;
  }

  /**
   * Render a developer-facing failure message. Stable across runs (no timestamps,
   * no absolute home dirs leaked) so it's safe to snapshot in tests.
   */
  override toString(): string {
    const lines: string[] = [];
    lines.push(`LaunchResolutionError: ${this.message}`);
    lines.push('');
    lines.push('Resolution attempts:');
    if (this.attempts.length === 0) {
      lines.push('  (none recorded)');
    } else {
      this.attempts.forEach((a, i) => {
        const where = a.path ? ` ${a.path}` : '';
        lines.push(`  ${i + 1}. [${a.step}] ${a.reason}${where}`);
        lines.push(`     ${a.detail}`);
      });
    }
    lines.push('');
    lines.push(`Detected: forge=${this.context.forgeDetected} builder=${this.context.builderDetected} package.json=${this.context.packageJsonFound}`);
    lines.push('');
    lines.push('Suggested fix:');
    lines.push(`  ${this.suggestion.explanation}`);
    lines.push(`  $ ${this.suggestion.command}`);
    return lines.join('\n');
  }

  override toJSON() {
    return {
      name: this.name,
      category: this.category,
      message: this.message,
      hint: this.hint,
      attempts: this.attempts,
      suggestion: this.suggestion,
      context: this.context,
    };
  }
}

/**
 * Choose a tailored suggestion based on what was detected during resolution.
 *
 *   - Forge config present, no built binary → `npx electron-forge make`
 *   - Builder config present, no built binary → `npx electron-builder build`
 *   - Neither → install electron + add `"main"` to package.json
 *   - No package.json at all → bootstrap one
 *   - package.json#main set but file missing → fix the main field
 */
export function suggestLaunchFix(
  ctx: LaunchResolutionContext,
  attempts: LaunchAttempt[],
): LaunchSuggestion {
  if (!ctx.packageJsonFound) {
    return {
      kind: 'create-package-json',
      command: 'npm init -y && npm install electron --save-dev',
      explanation:
        'No package.json found in this directory. Initialize one and install Electron to launch a raw-dev app.',
    };
  }

  const hasMissingMain = attempts.some(
    (a) => a.step === 'package.json#main' && a.reason === 'MAIN_FILE_NOT_FOUND',
  );
  if (hasMissingMain) {
    return {
      kind: 'fix-main',
      command: 'check that the file referenced by "main" in package.json actually exists',
      explanation:
        'package.json has a "main" field, but the referenced entry file is missing. Fix the path or restore the file.',
    };
  }

  if (ctx.forgeDetected) {
    return {
      kind: 'forge',
      command: 'npx electron-forge make',
      explanation:
        'Electron Forge config detected, but no built binary was found in out/. Run a Forge build to produce one.',
    };
  }
  if (ctx.builderDetected) {
    return {
      kind: 'builder',
      command: 'npx electron-builder build',
      explanation:
        'electron-builder config detected, but no built binary was found in dist/. Run an electron-builder build to produce one.',
    };
  }
  if (ctx.viteDetected) {
    return {
      kind: 'vite',
      command: 'npx electron-vite build',
      explanation:
        'electron-vite config detected, but no built binary was found in out/<arch>/. Run an electron-vite build to produce one.',
    };
  }
  if (ctx.quasarDetected) {
    return {
      kind: 'quasar',
      command: 'npx quasar build -m electron',
      explanation:
        'Quasar Framework config detected, but no built binary was found in dist/electron-bundle/. Run a Quasar electron build to produce one.',
    };
  }
  return {
    kind: 'install-electron',
    command: 'npm install electron --save-dev',
    explanation:
      'Neither Electron Forge nor electron-builder were detected. Install electron as a devDependency and add "main": "main.js" to package.json for raw-dev launching.',
  };
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 3,
  baseDelayMs = 150,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, baseDelayMs * 2 ** attempt));
      }
    }
  }
  throw lastError;
}

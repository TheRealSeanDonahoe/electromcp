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

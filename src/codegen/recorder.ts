/**
 * Append-only ring buffer for recording MCP tool calls during a codegen session.
 *
 * State is module-level so any instrumented tool dispatch can call `record()`
 * without threading a recorder reference through every layer.
 *
 * v2.0 design:
 * - `start()` clears the buffer and flips the active flag.
 * - `stop()` flips the flag off; the buffer remains until the next `start()` or `export()` clears it.
 * - `record()` is a no-op when inactive.
 * - Ring buffer caps memory; oldest entries dropped first.
 */

export interface RecordedCall {
  /** ISO timestamp of when the call started (best effort — use server clock). */
  timestamp: string;
  /** Tool name (e.g. "ui_click", "app_launch"). */
  tool: string;
  /** Arguments the tool was called with. JSON-cloneable subset only. */
  args: Record<string, unknown>;
  /** Brief summary of the return value (truncated). */
  resultSummary?: string;
  /** Whether the tool reported isError. */
  isError?: boolean;
  /** Duration in ms. */
  durationMs?: number;
}

const DEFAULT_CAPACITY = 1000;

let _active = false;
let _buffer: RecordedCall[] = [];
let _capacity = DEFAULT_CAPACITY;
let _startedAt: string | null = null;

export function startRecording(opts?: { capacity?: number }): void {
  _active = true;
  _capacity = opts?.capacity ?? DEFAULT_CAPACITY;
  _buffer = [];
  _startedAt = new Date().toISOString();
}

export function stopRecording(): void {
  _active = false;
}

export function isRecording(): boolean {
  return _active;
}

export function getStartedAt(): string | null {
  return _startedAt;
}

export function record(call: RecordedCall): void {
  if (!_active) return;
  _buffer.push(call);
  while (_buffer.length > _capacity) {
    _buffer.shift();
  }
}

export function snapshot(): RecordedCall[] {
  return _buffer.slice();
}

export function clearRecording(): void {
  _buffer = [];
  _startedAt = null;
  _active = false;
}

/**
 * Truncate a value for `resultSummary`. Keeps tool transcripts compact.
 * Strips base64 image data (we don't want PNG bytes in a spec file).
 */
export function summarizeResult(value: unknown, maxLen = 200): string {
  try {
    if (value === null || value === undefined) return String(value);
    let s: string;
    if (typeof value === 'string') {
      s = value;
    } else {
      // Strip large image payloads before serializing.
      const cleaned = stripImageData(value);
      s = JSON.stringify(cleaned);
    }
    if (s.length > maxLen) {
      return s.slice(0, maxLen) + `…[+${s.length - maxLen} chars]`;
    }
    return s;
  } catch {
    return '[unserializable]';
  }
}

function stripImageData(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripImageData);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === 'data' && typeof v === 'string' && v.length > 256) {
        out[k] = `[base64:${v.length}b]`;
      } else {
        out[k] = stripImageData(v);
      }
    }
    return out;
  }
  return value;
}

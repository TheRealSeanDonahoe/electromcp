import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const DIR = path.join(os.homedir(), '.electron-mcp');
const FILE = path.join(DIR, 'telemetry.jsonl');
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_LINE_BYTES = 3900;

function truncateToBytes(value: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const bytes = encoder.encode(value);
  if (bytes.length <= maxBytes) return value;
  return decoder.decode(bytes.slice(0, maxBytes)) + '…';
}

function safeLine(event: object): string {
  const base = { ts: new Date().toISOString(), ...event };
  let line = JSON.stringify(base);

  if (Buffer.byteLength(line) <= MAX_LINE_BYTES) return line;

  // Truncate string values (except ts/category/tool/event) until it fits
  const obj = base as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (['ts', 'category', 'tool', 'event'].includes(key)) continue;
    if (typeof obj[key] === 'string') {
      obj[key] = truncateToBytes(obj[key] as string, 200);
    }
    line = JSON.stringify(obj);
    if (Buffer.byteLength(line) <= MAX_LINE_BYTES) break;
  }

  return line;
}

export class Telemetry {
  private ready = false;

  private ensureDir(): void {
    if (this.ready) return;
    if (!fs.existsSync(DIR)) fs.mkdirSync(DIR, { recursive: true });
    this.ready = true;
  }

  private rotate(): void {
    try {
      const stat = fs.statSync(FILE);
      if (stat.size >= MAX_FILE_BYTES) {
        fs.renameSync(FILE, FILE + '.1');
      }
    } catch {
      // File doesn't exist yet — nothing to rotate
    }
  }

  record(event: object): void {
    try {
      this.ensureDir();
      this.rotate();
      fs.appendFileSync(FILE, safeLine(event) + '\n', 'utf8');
    } catch {
      // Telemetry must never crash the server
    }
  }
}

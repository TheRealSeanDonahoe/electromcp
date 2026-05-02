// ---------------------------------------------------------------------------
// Process discovery — find running Electron apps by name (M7)
// ---------------------------------------------------------------------------
//
// Pure functions powering `app_attach_by_name`. Splitting these out from the
// MCP tool registration makes them trivially testable: the parser takes a raw
// `ps`/`Get-Process` output string, so we never need to spawn a real process
// in tests. The async `listElectronProcesses` is a thin shell around
// `execFile` + `parseProcessList` that picks the right command per platform.
//
// LIMITATIONS (documented for honesty):
//   - Argv parsing splits on whitespace. Quoted arguments containing spaces
//     will fragment. For our purposes (extracting --remote-debugging-port=N
//     by regex) this is fine — the flag itself never contains whitespace.
//   - Name matching is a case-insensitive substring on the process command.
//     This is intentionally permissive so users don't have to know whether
//     Electron is launched as "MyApp", "MyApp Helper", or
//     "/Applications/MyApp.app/Contents/MacOS/MyApp".
// ---------------------------------------------------------------------------

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface ElectronProcInfo {
  pid: number;
  /** App bundle name (best-effort: derived from the executable path / .app bundle). */
  name: string;
  argv: string[];
  /** Parsed from --remote-debugging-port=N; null if absent or unparseable. */
  debugPort: number | null;
}

const DEBUG_PORT_RE = /--remote-debugging-port=(\d+)/;

/**
 * Extract a human-friendly app name from a command path.
 *   /Applications/MyApp.app/Contents/MacOS/MyApp  → "MyApp"
 *   /usr/lib/myapp/myapp                          → "myapp"
 *   C:\Program Files\MyApp\MyApp.exe              → "MyApp"
 */
export function deriveAppName(commandPath: string): string {
  // Prefer the .app bundle name on macOS — it's the user-facing identity.
  const appMatch = commandPath.match(/([^/\\]+)\.app[/\\]/);
  if (appMatch) return appMatch[1];
  // Fallback: basename minus .exe extension.
  const base = commandPath.split(/[\\/]/).pop() ?? commandPath;
  return base.replace(/\.exe$/i, '');
}

/**
 * Parse a `ps -ww -A -o pid=,command=` style output into ElectronProcInfo[].
 * Filters to rows whose command contains "Electron" or ".app/Contents/MacOS/"
 * (covers both packaged Electron apps and raw dev runs).
 *
 * Each row is `<pid>  <command...>`. We split on the first whitespace gap to
 * separate pid from the rest, then split the rest on whitespace for argv.
 */
export function parseProcessList(raw: string): ElectronProcInfo[] {
  const out: ElectronProcInfo[] = [];
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const m = trimmed.match(/^(\d+)\s+(.+)$/);
    if (!m) continue;
    const pid = Number(m[1]);
    const command = m[2];
    // Filter: only rows that look like Electron processes.
    if (!/Electron/i.test(command) && !/\.app[/\\]Contents[/\\]MacOS[/\\]/.test(command)) {
      continue;
    }
    const argv = command.split(/\s+/);
    const exec = argv[0] ?? '';
    const portMatch = command.match(DEBUG_PORT_RE);
    const debugPort = portMatch ? Number(portMatch[1]) : null;
    out.push({
      pid,
      name: deriveAppName(exec),
      argv,
      debugPort,
    });
  }
  return out;
}

/**
 * Parse PowerShell `Get-Process | Format-List Id,Name,CommandLine` output.
 * Each record is a block of `Key : Value` lines separated by blank lines.
 */
export function parseWindowsProcessList(raw: string): ElectronProcInfo[] {
  const out: ElectronProcInfo[] = [];
  const blocks = raw.split(/\r?\n\s*\r?\n/);
  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    const fields: Record<string, string> = {};
    for (const line of lines) {
      const m = line.match(/^([A-Za-z]+)\s*:\s*(.*)$/);
      if (m) fields[m[1].toLowerCase()] = m[2].trim();
    }
    const idStr = fields.id;
    const cmd = fields.commandline ?? '';
    const name = fields.name ?? '';
    if (!idStr || !cmd) continue;
    if (!/electron/i.test(cmd) && !/electron/i.test(name)) continue;
    const pid = Number(idStr);
    if (!Number.isFinite(pid)) continue;
    const argv = cmd.split(/\s+/);
    const portMatch = cmd.match(DEBUG_PORT_RE);
    const debugPort = portMatch ? Number(portMatch[1]) : null;
    out.push({
      pid,
      name: name || deriveAppName(argv[0] ?? ''),
      argv,
      debugPort,
    });
  }
  return out;
}

/**
 * Run the platform-appropriate process-list command and parse the output.
 * Uses execFile (NOT exec) to avoid shell injection. Never throws on parse
 * failures — returns [] if the underlying command fails.
 */
export async function listElectronProcesses(): Promise<ElectronProcInfo[]> {
  try {
    if (process.platform === 'win32') {
      const { stdout } = await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-Command',
        'Get-Process | Format-List Id,Name,CommandLine',
      ]);
      return parseWindowsProcessList(stdout);
    }
    // macOS + Linux
    const { stdout } = await execFileAsync('ps', ['-ww', '-A', '-o', 'pid=,command=']);
    return parseProcessList(stdout);
  } catch {
    return [];
  }
}

/** Case-insensitive substring match against either name or argv[0]. */
export function findByName(procs: ElectronProcInfo[], name: string): ElectronProcInfo[] {
  const needle = name.toLowerCase();
  return procs.filter((p) => {
    if (p.name.toLowerCase().includes(needle)) return true;
    const exec = (p.argv[0] ?? '').toLowerCase();
    return exec.includes(needle);
  });
}

/** Pick the first match with a parseable debug port. Returns null if none. */
export function selectAttachable(matches: ElectronProcInfo[]): ElectronProcInfo | null {
  for (const m of matches) {
    if (m.debugPort !== null) return m;
  }
  return null;
}

/**
 * Build a copy-pasteable relaunch command for the host OS.
 * The user is expected to quit + relaunch with --remote-debugging-port=9222.
 */
export function relaunchCommandFor(name: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'darwin') {
    return `osascript -e 'quit app "${name}"' && open -a "${name}" --args --remote-debugging-port=9222`;
  }
  if (platform === 'win32') {
    return `Stop-Process -Name "${name}"; Start-Process "${name}" -ArgumentList '--remote-debugging-port=9222'`;
  }
  // linux + everything else
  return `pkill -f "${name}" ; "${name}" --remote-debugging-port=9222 &`;
}

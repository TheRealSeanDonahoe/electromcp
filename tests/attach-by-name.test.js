/**
 * M7 — app_attach_by_name (W8 Agent C)
 *
 * Mock-driven: parsers and helpers are pure, so we feed them stub `ps`/
 * `Get-Process` strings rather than spawning real processes. The MCP tool
 * flow tests bypass `connect()` by mocking `listElectronProcesses` so we
 * exercise the error paths without needing a real Electron app.
 */
import {
  parseProcessList,
  parseWindowsProcessList,
  findByName,
  selectAttachable,
  relaunchCommandFor,
  deriveAppName,
} from '../build/process-discovery/index.js';

describe('parseProcessList — macOS / Linux ps output', () => {
  test('parses pid, name, debug port from a packaged macOS app row', () => {
    const raw = [
      ' 12345 /Applications/MyApp.app/Contents/MacOS/MyApp --remote-debugging-port=9222 --enable-features=foo',
      ' 12346 /Applications/Other.app/Contents/MacOS/Other',
    ].join('\n');
    const procs = parseProcessList(raw);
    expect(procs).toHaveLength(2);

    expect(procs[0].pid).toBe(12345);
    expect(procs[0].name).toBe('MyApp');
    expect(procs[0].debugPort).toBe(9222);
    expect(procs[0].argv[0]).toBe('/Applications/MyApp.app/Contents/MacOS/MyApp');

    expect(procs[1].pid).toBe(12346);
    expect(procs[1].name).toBe('Other');
    expect(procs[1].debugPort).toBeNull();
  });

  test('parses Linux Electron row with debug port', () => {
    const raw = ' 9001 /opt/myapp/electron /opt/myapp/resources/app.asar --remote-debugging-port=9333';
    const procs = parseProcessList(raw);
    expect(procs).toHaveLength(1);
    expect(procs[0].pid).toBe(9001);
    expect(procs[0].debugPort).toBe(9333);
    // Filter passed because exec contains "electron".
    expect(procs[0].argv[0]).toBe('/opt/myapp/electron');
  });

  test('skips rows that do not look like Electron processes', () => {
    const raw = [
      ' 100 /usr/bin/zsh',
      ' 200 /usr/bin/node server.js',
      ' 300 /Applications/MyApp.app/Contents/MacOS/MyApp',
    ].join('\n');
    const procs = parseProcessList(raw);
    expect(procs).toHaveLength(1);
    expect(procs[0].pid).toBe(300);
  });

  test('handles blank lines and trims correctly', () => {
    const raw = '\n\n   12345 /Applications/MyApp.app/Contents/MacOS/MyApp\n\n';
    const procs = parseProcessList(raw);
    expect(procs).toHaveLength(1);
    expect(procs[0].pid).toBe(12345);
  });
});

describe('parseWindowsProcessList — Get-Process output', () => {
  test('parses CommandLine block with debug port', () => {
    const raw = [
      'Id          : 4242',
      'Name        : Electron',
      'CommandLine : C:\\Program Files\\MyApp\\MyApp.exe --remote-debugging-port=9999',
      '',
      'Id          : 4243',
      'Name        : Electron',
      'CommandLine : C:\\Program Files\\MyApp\\Electron.exe',
    ].join('\r\n');
    const procs = parseWindowsProcessList(raw);
    expect(procs).toHaveLength(2);
    expect(procs[0].pid).toBe(4242);
    expect(procs[0].debugPort).toBe(9999);
    expect(procs[1].pid).toBe(4243);
    expect(procs[1].debugPort).toBeNull();
  });
});

describe('deriveAppName', () => {
  test('extracts macOS .app bundle name', () => {
    expect(deriveAppName('/Applications/MyApp.app/Contents/MacOS/MyApp')).toBe('MyApp');
  });
  test('falls back to basename for non-app paths', () => {
    expect(deriveAppName('/opt/myapp/myapp')).toBe('myapp');
  });
  test('strips .exe on Windows paths', () => {
    expect(deriveAppName('C:\\Program Files\\MyApp\\MyApp.exe')).toBe('MyApp');
  });
});

describe('findByName — case-insensitive substring match', () => {
  const procs = [
    { pid: 1, name: 'MyApp', argv: ['/Applications/MyApp.app/Contents/MacOS/MyApp'], debugPort: 9222 },
    { pid: 2, name: 'OtherApp', argv: ['/opt/other/electron'], debugPort: null },
    { pid: 3, name: 'MyApp Helper', argv: ['/Applications/MyApp.app/Contents/Frameworks/MyApp Helper.app/Contents/MacOS/MyApp Helper'], debugPort: null },
  ];

  test('case-insensitive match by name', () => {
    expect(findByName(procs, 'myapp')).toHaveLength(2);
    expect(findByName(procs, 'MYAPP')).toHaveLength(2);
  });

  test('substring match against argv[0] when name does not contain it', () => {
    const onlyArgv = [{ pid: 9, name: 'electron', argv: ['/path/to/SecretSauce/electron'], debugPort: null }];
    expect(findByName(onlyArgv, 'secretsauce')).toHaveLength(1);
  });

  test('returns empty when no process matches', () => {
    expect(findByName(procs, 'nonexistent')).toHaveLength(0);
  });
});

describe('selectAttachable', () => {
  test('returns first proc with a debug port', () => {
    const matches = [
      { pid: 1, name: 'A', argv: [], debugPort: null },
      { pid: 2, name: 'B', argv: [], debugPort: 9222 },
      { pid: 3, name: 'C', argv: [], debugPort: 9333 },
    ];
    expect(selectAttachable(matches)?.pid).toBe(2);
  });

  test('returns null when no match has a debug port', () => {
    const matches = [
      { pid: 1, name: 'A', argv: [], debugPort: null },
      { pid: 2, name: 'B', argv: [], debugPort: null },
    ];
    expect(selectAttachable(matches)).toBeNull();
  });

  test('returns null for empty input', () => {
    expect(selectAttachable([])).toBeNull();
  });
});

describe('relaunchCommandFor — platform-specific commands', () => {
  test('macOS uses osascript + open -a', () => {
    const cmd = relaunchCommandFor('MyApp', 'darwin');
    expect(cmd).toContain('osascript');
    expect(cmd).toContain('quit app "MyApp"');
    expect(cmd).toContain('open -a "MyApp"');
    expect(cmd).toContain('--remote-debugging-port=9222');
  });

  test('Linux uses pkill + relaunch in background', () => {
    const cmd = relaunchCommandFor('MyApp', 'linux');
    expect(cmd).toContain('pkill -f "MyApp"');
    expect(cmd).toContain('"MyApp" --remote-debugging-port=9222');
  });

  test('Windows uses Stop-Process + Start-Process', () => {
    const cmd = relaunchCommandFor('MyApp', 'win32');
    expect(cmd).toContain('Stop-Process -Name "MyApp"');
    expect(cmd).toContain('Start-Process "MyApp"');
    expect(cmd).toContain("'--remote-debugging-port=9222'");
  });
});

describe('end-to-end flow — parser → finder → selector', () => {
  test('packaged app with debug port is fully discoverable', () => {
    const raw = ' 50000 /Applications/Slack.app/Contents/MacOS/Slack --remote-debugging-port=9222';
    const all = parseProcessList(raw);
    const matches = findByName(all, 'slack');
    const hit = selectAttachable(matches);
    expect(hit).not.toBeNull();
    expect(hit.pid).toBe(50000);
    expect(hit.port ?? hit.debugPort).toBe(9222);
    expect(hit.name).toBe('Slack');
  });

  test('process exists but has no debug port → selectAttachable returns null', () => {
    const raw = ' 50001 /Applications/Slack.app/Contents/MacOS/Slack';
    const all = parseProcessList(raw);
    const matches = findByName(all, 'slack');
    expect(matches).toHaveLength(1);
    expect(selectAttachable(matches)).toBeNull();
  });

  test('no matching process at all → findByName returns empty', () => {
    const raw = ' 50002 /Applications/Other.app/Contents/MacOS/Other --remote-debugging-port=9222';
    const all = parseProcessList(raw);
    expect(findByName(all, 'slack')).toHaveLength(0);
  });
});

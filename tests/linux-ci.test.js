/**
 * Tests for src/linux-ci.ts and src/apparmor.ts.
 *
 * Pure unit tests — never spawn xvfb-run or apparmor_parser. Every external
 * dependency (process.platform, env, file reads, parser invocation) is
 * injected through the env-bag form of each helper.
 */

import { jest } from '@jest/globals';
import {
  wrapForLinuxCI,
  needsXvfb,
  _internal as ciInternal,
} from '../build/linux-ci.js';
import {
  checkAndMaybeInstallAppArmor,
  _internal as apparmorInternal,
} from '../build/apparmor.js';

describe('wrapForLinuxCI — platform gating', () => {
  test('macOS: pass through unchanged', () => {
    const out = wrapForLinuxCI(
      { cmd: '/usr/local/electron', args: ['main.js', '--remote-debugging-port=0'] },
      { platform: 'darwin' },
    );
    expect(out.cmd).toBe('/usr/local/electron');
    expect(out.args).toEqual(['main.js', '--remote-debugging-port=0']);
  });

  test('Windows: pass through unchanged', () => {
    const out = wrapForLinuxCI(
      { cmd: 'C:/electron.exe', args: ['main.js'] },
      { platform: 'win32' },
    );
    expect(out.cmd).toBe('C:/electron.exe');
    expect(out.args).toEqual(['main.js']);
  });

  test('Linux WITH DISPLAY: pass through unchanged', () => {
    const out = wrapForLinuxCI(
      { cmd: '/usr/bin/electron', args: ['main.js'] },
      { platform: 'linux', display: ':0' },
    );
    expect(out.cmd).toBe('/usr/bin/electron');
    expect(out.args).toEqual(['main.js']);
  });

  test('Linux WITH WAYLAND_DISPLAY: pass through unchanged', () => {
    const out = wrapForLinuxCI(
      { cmd: '/usr/bin/electron', args: ['main.js'] },
      { platform: 'linux', waylandDisplay: 'wayland-0' },
    );
    expect(out.cmd).toBe('/usr/bin/electron');
    expect(out.args).toEqual(['main.js']);
  });
});

describe('wrapForLinuxCI — Linux + no display', () => {
  test('rewrites cmd to xvfb-run with screen args', () => {
    const out = wrapForLinuxCI(
      { cmd: '/usr/bin/electron', args: ['main.js', '--remote-debugging-port=0'] },
      {
        platform: 'linux',
        display: undefined,
        waylandDisplay: undefined,
        whichXvfbRun: () => '/usr/bin/xvfb-run',
      },
    );
    expect(out.cmd).toBe('/usr/bin/xvfb-run');
    expect(out.args).toEqual([
      '-a',
      `--server-args=${ciInternal.DEFAULT_XVFB_SERVER_ARGS}`,
      '/usr/bin/electron',
      'main.js',
      '--remote-debugging-port=0',
    ]);
  });

  test('throws structured error when xvfb-run is missing', () => {
    expect(() =>
      wrapForLinuxCI(
        { cmd: '/usr/bin/electron', args: [] },
        {
          platform: 'linux',
          display: undefined,
          waylandDisplay: undefined,
          whichXvfbRun: () => null,
        },
      ),
    ).toThrow(/xvfb-run.*not installed/);

    // Confirm the install hint mentions all three package managers.
    let caught;
    try {
      wrapForLinuxCI(
        { cmd: '/usr/bin/electron', args: [] },
        {
          platform: 'linux',
          display: undefined,
          waylandDisplay: undefined,
          whichXvfbRun: () => null,
        },
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeDefined();
    expect(caught.category).toBe('invalid_input');
    expect(caught.message).toMatch(/apt-get install/);
    expect(caught.message).toMatch(/dnf install.*xorg-x11-server-Xvfb/);
    expect(caught.message).toMatch(/apk add xvfb-run/);
  });
});

describe('needsXvfb', () => {
  test('only true on Linux without any display var', () => {
    expect(needsXvfb({ platform: 'linux' })).toBe(true);
    expect(needsXvfb({ platform: 'linux', display: ':0' })).toBe(false);
    expect(needsXvfb({ platform: 'linux', waylandDisplay: 'wayland-0' })).toBe(false);
    expect(needsXvfb({ platform: 'darwin' })).toBe(false);
    expect(needsXvfb({ platform: 'win32' })).toBe(false);
  });
});

describe('checkAndMaybeInstallAppArmor', () => {
  test('non-Linux: no-op', async () => {
    const warn = jest.fn();
    const result = await checkAndMaybeInstallAppArmor({
      platform: 'darwin',
      warn,
    });
    expect(result).toEqual({ restricted: false, installed: false });
    expect(warn).not.toHaveBeenCalled();
  });

  test('Linux non-Ubuntu: no-op', async () => {
    const warn = jest.fn();
    const result = await checkAndMaybeInstallAppArmor({
      platform: 'linux',
      readFile: async (p) =>
        p === apparmorInternal.OS_RELEASE_PATH
          ? 'ID=fedora\nVERSION_ID=40\n'
          : null,
      warn,
    });
    expect(result.restricted).toBe(false);
    expect(result.distroId).toBe('fedora');
    expect(warn).not.toHaveBeenCalled();
  });

  test('Ubuntu 22.04: no-op (below threshold)', async () => {
    const warn = jest.fn();
    const result = await checkAndMaybeInstallAppArmor({
      platform: 'linux',
      readFile: async (p) =>
        p === apparmorInternal.OS_RELEASE_PATH
          ? 'ID=ubuntu\nVERSION_ID="22.04"\n'
          : '1',
      warn,
    });
    expect(result.restricted).toBe(false);
    expect(result.distroId).toBe('ubuntu');
    expect(result.versionId).toBe('22.04');
    expect(warn).not.toHaveBeenCalled();
  });

  test('Ubuntu 24.04 + restrict knob = 1 + auto-install OFF: warn only', async () => {
    const warn = jest.fn();
    const writeFile = jest.fn();
    const runParser = jest.fn();

    const result = await checkAndMaybeInstallAppArmor({
      platform: 'linux',
      autoInstallEnabled: false,
      readFile: async (p) => {
        if (p === apparmorInternal.OS_RELEASE_PATH) {
          return 'ID=ubuntu\nVERSION_ID="24.04"\nNAME="Ubuntu"\n';
        }
        if (p === apparmorInternal.RESTRICT_KNOB) return '1\n';
        return null;
      },
      warn,
      writeFile,
      runParser,
    });

    expect(result.restricted).toBe(true);
    expect(result.installed).toBe(false);
    expect(result.versionId).toBe('24.04');
    expect(warn).toHaveBeenCalledTimes(1);
    const banner = warn.mock.calls[0][0];
    expect(banner).toMatch(/Ubuntu 24\.04\+ detected/);
    expect(banner).toMatch(/AppArmor profile/);
    expect(banner).toMatch(/--no-sandbox/);
    expect(banner).toMatch(/INSECURE/);
    // Auto-install OFF — never touch fs / parser.
    expect(writeFile).not.toHaveBeenCalled();
    expect(runParser).not.toHaveBeenCalled();
  });

  test('Ubuntu 24.04 + restrict knob = 0: no warning', async () => {
    const warn = jest.fn();
    const result = await checkAndMaybeInstallAppArmor({
      platform: 'linux',
      readFile: async (p) => {
        if (p === apparmorInternal.OS_RELEASE_PATH) {
          return 'ID=ubuntu\nVERSION_ID="24.04"\n';
        }
        if (p === apparmorInternal.RESTRICT_KNOB) return '0';
        return null;
      },
      warn,
    });
    expect(result.restricted).toBe(false);
    expect(result.restrictValue).toBe('0');
    expect(warn).not.toHaveBeenCalled();
  });

  test('auto-install ON: writes profile and reloads parser', async () => {
    const warn = jest.fn();
    const writeFile = jest.fn(async () => undefined);
    const runParser = jest.fn();

    const result = await checkAndMaybeInstallAppArmor({
      platform: 'linux',
      autoInstallEnabled: true,
      readFile: async (p) => {
        if (p === apparmorInternal.OS_RELEASE_PATH) {
          return 'ID=ubuntu\nVERSION_ID="24.04"\n';
        }
        if (p === apparmorInternal.RESTRICT_KNOB) return '1';
        return null;
      },
      warn,
      writeFile,
      runParser,
    });

    expect(result.restricted).toBe(true);
    expect(result.installed).toBe(true);
    expect(writeFile).toHaveBeenCalledWith(
      apparmorInternal.PROFILE_PATH,
      apparmorInternal.PROFILE_BODY,
    );
    expect(runParser).toHaveBeenCalledWith(apparmorInternal.PROFILE_PATH);
    // Don't double-warn when we're actually fixing the issue.
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('apparmor _internal helpers', () => {
  test('parseOsRelease handles quoted and unquoted values', () => {
    const out = apparmorInternal.parseOsRelease(
      [
        '# comment',
        'ID=ubuntu',
        'VERSION_ID="24.04"',
        "PRETTY_NAME='Ubuntu 24.04 LTS'",
        'NAME=Ubuntu',
      ].join('\n'),
    );
    expect(out.id).toBe('ubuntu');
    expect(out.versionId).toBe('24.04');
  });

  test('versionGte', () => {
    expect(apparmorInternal.versionGte('24.04', '24.04')).toBe(true);
    expect(apparmorInternal.versionGte('24.10', '24.04')).toBe(true);
    expect(apparmorInternal.versionGte('25.04', '24.04')).toBe(true);
    expect(apparmorInternal.versionGte('22.04', '24.04')).toBe(false);
    expect(apparmorInternal.versionGte('24.03', '24.04')).toBe(false);
  });
});

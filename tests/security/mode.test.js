// T8.4 — readonly-mode tests
import {
  getMode,
  isWriteTool,
  requireWrite,
  assertWriteAllowed,
  ReadonlyModeError,
} from '../../build/security/mode.js';

describe('isWriteTool', () => {
  test.each([
    ['slack_send_message', true],
    ['slack_post_comment', true],
    ['slack_create_channel', true],
    ['slack_delete_message', true],
    ['slack_update_status', true],
    ['slack_modify_channel', true],
    ['SEND_MESSAGE', true], // case-insensitive
    ['slack_read_channel', false],
    ['slack_list_channels', false],
    ['slack_get_user', false],
    ['discord_search', false],
    // Tricky names: substring should not match without word boundary
    ['legend_of_zelda', false], // "send" inside "legend" — should NOT match
    ['posted_at_field', false],
  ])('%s → write=%s', (name, expected) => {
    expect(isWriteTool(name)).toBe(expected);
  });
});

describe('getMode', () => {
  let originalEnv;
  beforeEach(() => {
    originalEnv = process.env.ELECTROMCP_MODE;
  });
  afterEach(() => {
    if (originalEnv === undefined) delete process.env.ELECTROMCP_MODE;
    else process.env.ELECTROMCP_MODE = originalEnv;
  });

  test('default is readonly', () => {
    delete process.env.ELECTROMCP_MODE;
    expect(getMode()).toBe('readonly');
  });

  test('"write" → write', () => {
    process.env.ELECTROMCP_MODE = 'write';
    expect(getMode()).toBe('write');
  });

  test('any other value → readonly', () => {
    process.env.ELECTROMCP_MODE = 'something-else';
    expect(getMode()).toBe('readonly');
    process.env.ELECTROMCP_MODE = '';
    expect(getMode()).toBe('readonly');
  });
});

describe('requireWrite (env-driven)', () => {
  let originalEnv;
  beforeEach(() => {
    originalEnv = process.env.ELECTROMCP_MODE;
  });
  afterEach(() => {
    if (originalEnv === undefined) delete process.env.ELECTROMCP_MODE;
    else process.env.ELECTROMCP_MODE = originalEnv;
  });

  test('readonly mode blocks write tools', () => {
    delete process.env.ELECTROMCP_MODE;
    expect(() => requireWrite('slack_send_message')).toThrow(ReadonlyModeError);
  });

  test('readonly mode permits read tools', () => {
    delete process.env.ELECTROMCP_MODE;
    expect(() => requireWrite('slack_read_channel')).not.toThrow();
  });

  test('write mode permits write tools', () => {
    process.env.ELECTROMCP_MODE = 'write';
    expect(() => requireWrite('slack_send_message')).not.toThrow();
  });

  test('error includes tool name', () => {
    delete process.env.ELECTROMCP_MODE;
    let err;
    try {
      requireWrite('slack_post_comment');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ReadonlyModeError);
    expect(err.toolName).toBe('slack_post_comment');
    expect(err.message).toContain('slack_post_comment');
  });
});

describe('assertWriteAllowed (explicit mode)', () => {
  test('readonly + write tool → throw', () => {
    expect(() =>
      assertWriteAllowed({ mode: 'readonly', action: 'slack_send_message' }),
    ).toThrow(ReadonlyModeError);
  });

  test('write + write tool → pass', () => {
    expect(() =>
      assertWriteAllowed({ mode: 'write', action: 'slack_send_message' }),
    ).not.toThrow();
  });

  test('readonly + read tool → pass', () => {
    expect(() =>
      assertWriteAllowed({ mode: 'readonly', action: 'slack_read_channel' }),
    ).not.toThrow();
  });

  test('write + read tool → pass', () => {
    expect(() =>
      assertWriteAllowed({ mode: 'write', action: 'slack_read_channel' }),
    ).not.toThrow();
  });
});

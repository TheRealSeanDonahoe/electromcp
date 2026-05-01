// T8.2 — pii-redact tests
import { redact, redactObject, luhnValid } from '../../build/security/pii-redact.js';

describe('redact — email', () => {
  test('redacts a plain email', () => {
    expect(redact('contact me at john@example.com please')).toBe(
      'contact me at [REDACTED-EMAIL] please',
    );
  });

  test('redacts multiple emails', () => {
    const input = 'a@b.com and c.d+tag@e-f.co.uk';
    const out = redact(input);
    expect(out).toContain('[REDACTED-EMAIL]');
    expect(out).not.toContain('a@b.com');
    expect(out).not.toContain('c.d+tag@e-f.co.uk');
  });

  test('skips when allow includes email', () => {
    expect(redact('a@b.com', { allow: ['email'] })).toBe('a@b.com');
  });
});

describe('redact — phone', () => {
  test('redacts E.164', () => {
    expect(redact('call +15551234567 today')).toContain('[REDACTED-PHONE]');
  });

  test('redacts US format with parens', () => {
    expect(redact('(555) 123-4567')).toBe('[REDACTED-PHONE]');
  });

  test('redacts dot-separated', () => {
    expect(redact('555.123.4567')).toBe('[REDACTED-PHONE]');
  });

  test('redacts dashed', () => {
    expect(redact('555-123-4567')).toBe('[REDACTED-PHONE]');
  });

  test('does not redact short numeric strings', () => {
    expect(redact('order #1234')).toBe('order #1234');
  });
});

describe('redact — credit card', () => {
  test('redacts a Luhn-valid Visa', () => {
    // 4111-1111-1111-1111 is the canonical Luhn-valid test card
    expect(redact('card 4111-1111-1111-1111 expires soon')).toContain('[REDACTED-CC]');
  });

  test('redacts space-separated', () => {
    expect(redact('4111 1111 1111 1111')).toBe('[REDACTED-CC]');
  });

  test('does NOT redact Luhn-invalid digits', () => {
    expect(redact('1234-5678-9012-3456')).toContain('1234-5678-9012-3456');
  });
});

describe('redact — SSN', () => {
  test('redacts US SSN', () => {
    expect(redact('SSN: 123-45-6789')).toBe('SSN: [REDACTED-SSN]');
  });

  test('does not redact non-SSN dashed numbers', () => {
    expect(redact('id: 12-34-56')).toBe('id: 12-34-56');
  });
});

describe('redact — combined', () => {
  test('redacts a mixed message', () => {
    const input = 'Email john@x.com or call (555) 123-4567. CC 4111111111111111. SSN 123-45-6789.';
    const out = redact(input);
    expect(out).toContain('[REDACTED-EMAIL]');
    expect(out).toContain('[REDACTED-PHONE]');
    expect(out).toContain('[REDACTED-CC]');
    expect(out).toContain('[REDACTED-SSN]');
    expect(out).not.toContain('john@x.com');
    expect(out).not.toContain('4111111111111111');
    expect(out).not.toContain('123-45-6789');
  });

  test('allow:"all" disables all redaction', () => {
    const input = 'a@b.com 555-123-4567 4111111111111111';
    expect(redact(input, { allow: 'all' })).toBe(input);
  });

  test('allow: subset preserves listed kinds only', () => {
    const out = redact('a@b.com and 4111111111111111', { allow: ['creditcard'] });
    expect(out).toContain('[REDACTED-EMAIL]');
    expect(out).toContain('4111111111111111');
  });

  test('non-string passthrough', () => {
    expect(redact(123)).toBe(123);
    expect(redact(null)).toBe(null);
  });
});

describe('luhnValid', () => {
  test('valid Visa test card', () => {
    expect(luhnValid('4111111111111111')).toBe(true);
  });
  test('valid MC test card', () => {
    expect(luhnValid('5555555555554444')).toBe(true);
  });
  test('rejects Luhn-invalid', () => {
    expect(luhnValid('4111111111111112')).toBe(false);
  });
  test('rejects too short', () => {
    expect(luhnValid('411111')).toBe(false);
  });
  test('handles separators', () => {
    expect(luhnValid('4111-1111-1111-1111')).toBe(true);
  });
});

describe('redactObject', () => {
  test('redacts nested string values', () => {
    const input = {
      user: { email: 'a@b.com', name: 'John' },
      messages: ['call 555-123-4567', 'normal text'],
    };
    const out = redactObject(input);
    expect(out.user.email).toBe('[REDACTED-EMAIL]');
    expect(out.user.name).toBe('John');
    expect(out.messages[0]).toContain('[REDACTED-PHONE]');
    expect(out.messages[1]).toBe('normal text');
  });

  test('preserves non-string types', () => {
    const input = { count: 5, active: true, ts: null };
    expect(redactObject(input)).toEqual({ count: 5, active: true, ts: null });
  });

  test('handles cycles without infinite loop', () => {
    const obj = { name: 'a@b.com' };
    obj.self = obj;
    expect(() => redactObject(obj)).not.toThrow();
  });

  test('allow:"all" returns input unchanged', () => {
    const input = { email: 'a@b.com' };
    const out = redactObject(input, { allow: 'all' });
    expect(out).toBe(input);
  });

  test('does not recurse into class instances', () => {
    class Foo {
      constructor() {
        this.email = 'a@b.com';
      }
    }
    const inst = new Foo();
    const out = redactObject({ wrapper: inst });
    // Class instance pass-through; original stays unredacted at the leaf.
    expect(out.wrapper).toBe(inst);
  });
});

// Codex audit follow-up (2026-05-02): app_evaluate_main previously honored
// only ALLOW_MAIN_EVAL=1 and ignored the per-instance preset's allowMainEval
// flag. The gate now accepts EITHER. This pins both legs of the OR so a
// future refactor can't regress one without the other.

import { isMainEvalAllowed } from '../build/tools/debug.js';

describe('isMainEvalAllowed (pure gate)', () => {
  let originalEnv;

  beforeEach(() => {
    originalEnv = process.env.ALLOW_MAIN_EVAL;
    delete process.env.ALLOW_MAIN_EVAL;
  });

  afterEach(() => {
    if (originalEnv === undefined) delete process.env.ALLOW_MAIN_EVAL;
    else process.env.ALLOW_MAIN_EVAL = originalEnv;
  });

  test('blocked when env unset and allowMainEval false', () => {
    expect(isMainEvalAllowed({ allowMainEval: false })).toBe(false);
  });

  test('blocked when env unset and allowMainEval missing', () => {
    expect(isMainEvalAllowed({})).toBe(false);
  });

  test('allowed via env var even with allowMainEval false', () => {
    process.env.ALLOW_MAIN_EVAL = '1';
    expect(isMainEvalAllowed({ allowMainEval: false })).toBe(true);
  });

  test('allowed via preset (env unset)', () => {
    expect(isMainEvalAllowed({ allowMainEval: true })).toBe(true);
  });

  test('env values other than "1" do not enable', () => {
    process.env.ALLOW_MAIN_EVAL = 'true';
    expect(isMainEvalAllowed({ allowMainEval: false })).toBe(false);
    process.env.ALLOW_MAIN_EVAL = '0';
    expect(isMainEvalAllowed({ allowMainEval: false })).toBe(false);
  });
});

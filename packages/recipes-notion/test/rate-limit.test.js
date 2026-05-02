// W7 — rateLimit: bursting past the bucket forces the template's token
// acquire to await. We measure wall time across a burst to confirm the
// limiter actually delayed the second call.

import { notionSearch } from '../dist/index.js';
import {
  makeMockPage,
  makeElectronAppWithPage,
  makeRecipe,
  setAuditEnv,
} from './_harness.js';

describe('createNotionRecipe rateLimit', () => {
  let env;
  beforeEach(() => {
    env = setAuditEnv();
  });
  afterEach(() => env.cleanup());

  test('burst beyond bucket awaits delay before second call resolves', async () => {
    // 5 tokens/sec, bucket of 1 → first call passes immediately; second
    // call must wait ~200ms for the bucket to refill one token.
    const { recipe } = makeRecipe({
      rateLimit: { tokensPerSecond: 5, bucketSize: 1 },
    });
    const { page } = makeMockPage({ rows: ['x\nrow'] });
    const electronApp = makeElectronAppWithPage(page);

    const start = Date.now();
    await notionSearch({ recipe, query: 'a', workspace: 'mywksp', electronApp });
    await notionSearch({ recipe, query: 'b', workspace: 'mywksp', electronApp });
    const elapsed = Date.now() - start;

    // Lower bound: at 5 tok/s the second call needs ~200ms to mint a token.
    // We allow a 50ms slack for scheduler jitter on slow CI hardware.
    expect(elapsed).toBeGreaterThanOrEqual(150);
  });
});

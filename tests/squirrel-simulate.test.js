/**
 * T5.4 — app_squirrel_simulate test.
 *
 * Verifies that the squirrel-simulate tool relaunches the connected app with
 * the correct `--squirrel-<event>` argv flag prepended.
 *
 * Coverage (4 cases — one per event):
 *   - firstrun
 *   - install
 *   - update
 *   - uninstall
 *
 * For each, we:
 *   1. Connect the raw-dev fixture.
 *   2. Invoke the registered tool.
 *   3. Read process.argv from the freshly relaunched main process and assert
 *      it contains `--squirrel-<event>`.
 */
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { connect, disconnect, getConnection } from '../build/connection.js';
import { registerUpdateTools } from '../build/tools/update.js';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures/raw-dev/main.js');

function makeToolHarness() {
  const tools = new Map();
  const fakeServer = {
    tool: (name, _description, _schema, handler) => {
      tools.set(name, handler);
    },
  };
  registerUpdateTools(fakeServer, { record: () => {} });
  return {
    call: async (name, args = {}) => {
      const r = await tools.get(name)(args);
      const text = r?.content?.[0]?.text;
      const parsed = text ? JSON.parse(text) : null;
      return { result: r, parsed, isError: !!r?.isError };
    },
  };
}

const tools = makeToolHarness();

afterEach(async () => {
  try {
    await disconnect();
  } catch {
    /* ignore */
  }
});

describe('app_squirrel_simulate', () => {
  for (const event of ['firstrun', 'install', 'update', 'uninstall']) {
    test(`relaunches with --squirrel-${event} prepended to argv`, async () => {
      await connect({
        mode: 'launch',
        executablePath: electronBinary,
        args: [fixturePath],
      });

      const { parsed, isError } = await tools.call('app_squirrel_simulate', { event });
      expect(isError).toBe(false);
      expect(parsed.event).toBe(event);
      expect(parsed.mode).toBe('playwright-launch');
      expect(parsed.argv[0]).toBe(`--squirrel-${event}`);
      expect(parsed.argv).toContain(fixturePath);

      // Read the new main process's process.argv to verify the flag actually
      // landed in the relaunched binary.
      const conn = getConnection();
      const argv = await conn.electronApp.evaluate(() => process.argv);
      expect(argv.some((a) => a === `--squirrel-${event}`)).toBe(true);
    }, 60_000);
  }
});

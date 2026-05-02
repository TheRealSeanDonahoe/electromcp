#!/usr/bin/env node
// ---------------------------------------------------------------------------
// `electromcp` bin entry point (Track C — v2.1)
// ---------------------------------------------------------------------------
// Wires the CLI core (`./main.ts`) to process.argv / process.exit. All the
// real logic lives in main.ts so tests can call it with mocked argv + stdout.
// ---------------------------------------------------------------------------

import { runCli } from './main.js';

runCli()
  .then((code) => process.exit(code))
  .catch((err) => {
    process.stderr.write(`Fatal: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
    process.exit(1);
  });

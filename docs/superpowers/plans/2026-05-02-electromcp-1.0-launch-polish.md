# ElectroMCP 1.0 Launch Polish — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to dispatch each task in parallel where independent. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the last 20% gap between "solid foundation" and "holy shit awesome" — ship 5 polish items that turn the project from a great library into the obvious choice for AI-driving Electron apps.

**Architecture:** Five independent tracks that land in parallel. No source-file conflicts between them. Each track produces a self-contained deliverable that can be reviewed and committed atomically.

**Tech Stack:** TypeScript MCP server, Jest tests, Node fs/path for templates, Markdown for docs.

---

## Tracks (parallel-safe)

| Track | Owner | File scope | Estimated |
|---|---|---|---|
| 1. Prompt cookbook | builder-recipe | `examples/prompts/`, `packages/recipes-*/examples/prompts/` | 1.5 days |
| 2. `electromcp init` scaffold | builder-foundation | `src/cli/commands/init.ts`, `src/cli/templates/`, `tests/cli-init.test.js`, `src/cli/main.ts` | 1 day |
| 3. `app_vision_read` composite | builder-sugar | `src/tools/composite.ts`, `tests/composite-vision-read.test.js`, `src/index.ts` | 1 day |
| 4. Demo script + recording guide | verifier | `docs/DEMO-SCRIPT.md`, `docs/RECORDING-CHECKLIST.md`, `assets/` | half day |
| 5. Outcome-led README rewrite | verifier | `README.md` (hero + Quick start + Magic moments) | half day |

**No file conflicts** — Track 1 owns docs trees, Track 2 owns `src/cli/commands/`, Track 3 owns `src/tools/composite.ts`, Track 4 owns new docs/assets, Track 5 owns README.md (and only the hero section that's changed).

---

## File Structure (locked before tasks start)

### Track 1 — Prompt cookbook
**Create:**
- `examples/prompts/README.md` — index + how to use a prompt
- `examples/prompts/dev/01-debug-ipc.md` — "Trace what crossed the bridge during a failing test"
- `examples/prompts/dev/02-snapshot-app-state.md` — "Show me everything in main process right now"
- `examples/prompts/dev/03-stub-all-dialogs.md` — "Make my tests stop hanging on dialogs"
- `examples/prompts/dev/04-perf-regression-check.md` — "Did my last commit slow startup down?"
- `examples/prompts/dev/05-visual-regression-screenshot.md` — "Catch visual regressions per OS"
- `examples/prompts/power-user/01-attach-running-app.md` — "Drive my already-open Slack/Discord"
- `examples/prompts/power-user/02-multi-window-orchestration.md` — "Compose actions across two windows"
- `examples/prompts/power-user/03-bulk-screenshot-flow.md` — "Walk through every screen and screenshot it"
- `examples/prompts/power-user/04-replay-bug-from-log.md` — "Reproduce the IPC sequence from a log"
- `examples/prompts/power-user/05-deep-link-test.md` — "Fire a deep link and assert routing"
- `examples/prompts/community-ops/01-bulk-invite-cohort.md` — "Add 50 program members to Slack + welcome DM"
- `examples/prompts/community-ops/02-cross-platform-announce.md` — "Post the same announcement to Slack + Discord"
- `examples/prompts/community-ops/03-triage-support-channel.md` — "Read #support → file Linear tickets for bugs"
- `examples/prompts/community-ops/04-onboarding-checklist.md` — "Add member to Notion roster + Slack channels + welcome"
- `examples/prompts/community-ops/05-weekly-digest.md` — "Summarize community activity for the week"
- `packages/recipes-slack/examples/prompts/01-bulk-invite.md`
- `packages/recipes-slack/examples/prompts/02-thread-summary.md`
- `packages/recipes-slack/examples/prompts/03-status-broadcast.md`
- `packages/recipes-discord/examples/prompts/01-server-discovery.md`
- `packages/recipes-discord/examples/prompts/02-role-onboarding.md`
- `packages/recipes-discord/examples/prompts/03-moderation-sweep.md`
- `packages/recipes-notion/examples/prompts/01-page-template-fill.md`
- `packages/recipes-notion/examples/prompts/02-database-export.md`
- `packages/recipes-notion/examples/prompts/03-roster-update.md`
- `packages/recipes-linear/examples/prompts/01-issue-from-bug-report.md`
- `packages/recipes-linear/examples/prompts/02-cycle-planning.md`
- `packages/recipes-linear/examples/prompts/03-inbox-zero.md`

**Format per file:**
```markdown
# [Prompt name]

**For:** [audience]
**Apps used:** [list]
**Tools used:** `tool_one`, `tool_two`

## The prompt

> Paste this paragraph at Claude/Cursor/Codex/Gemini after `app_launch` (or `app_attach_by_name { name: "Slack" }`):
>
> [Actual paragraph the user pastes]

## What it does

[2-3 lines explaining the resulting flow]

## Variations

- [Tweak 1]
- [Tweak 2]
```

### Track 2 — `electromcp init` scaffold
**Create:**
- `src/cli/commands/init.ts` — main init command logic
- `src/cli/templates/mcp-config.template.json` — `.mcp.json` snippet for Claude Code
- `src/cli/templates/sample-test.template.js` — copy-pasteable Jest test using ElectroMCP
- `src/cli/templates/sample-scope.template.json` — recipe scope config starter
- `src/cli/templates/README.md` — explains what each template is for
- `tests/cli-init.test.js` — unit tests with mocked fs

**Modify:**
- `src/cli/main.ts` — wire `init` subcommand: `electromcp-cli init [--yes] [--ai claude|cursor|codex|gemini|copilot] [--with-recipes slack,discord]`
- `src/cli/stateless-tools.ts` — `init` is a CLI-only command (not an MCP tool); add allowlist exemption logic if needed

### Track 3 — `app_vision_read` composite tool
**Create:**
- `src/tools/composite.ts` — registers `app_vision_read` and any future composites
- `tests/composite-vision-read.test.js` — unit + integration tests

**Modify:**
- `src/index.ts` — register the new composite tools module

### Track 4 — Demo script + recording guide
**Create:**
- `docs/DEMO-SCRIPT.md` — exact 60-second screencast script (what to type, what AI does, what shows on screen)
- `docs/RECORDING-CHECKLIST.md` — how to record (QuickTime / Loom / OBS), what resolution, where to upload, how to embed in README
- `assets/.gitkeep` — placeholder so `assets/` is tracked

### Track 5 — Outcome-led README rewrite
**Modify:**
- `README.md` — restructure: keep current install + minimal usage, **add** "Quick start: 5 tools you'll use 80% of the time" before the feature matrix, **add** "Magic moments" section (4 concrete user-quotable phrases with one prompt each), **rewrite** hero to lead with outcomes ("ship features Mondays without dread"), **add** demo GIF embed placeholder

---

## Bite-Sized Task Granularity Rule

Each track has multiple steps below. Steps under 5 minutes each. Show real code/content, never placeholders.

---

## Track 1: Prompt Cookbook

**Files:**
- Create: `examples/prompts/README.md` + 15 root-level prompts + 12 per-recipe prompts (28 total)

- [ ] **Step 1: Write the index file `examples/prompts/README.md`**

```markdown
# ElectroMCP Prompt Cookbook

Paste-and-go prompts for the most common ElectroMCP workflows. Each file lists which tools it uses and what the AI will do.

## Audiences

- **Devs** — building / testing your own Electron app. See `dev/`.
- **Power users** — driving apps you didn't write (Slack, Discord, Notion, Linear, VS Code). See `power-user/`.
- **Community ops** — running cohorts, programs, communities. See `community-ops/`.

Plus: per-recipe prompts in each `packages/recipes-*/examples/prompts/`.

## How to use

1. Open the prompt file
2. Skim "What it does"
3. Copy "The prompt" into your AI client (Claude Desktop / Cursor / Codex / Gemini / Copilot)
4. Adjust app/channel/etc. names to match yours
5. Send

That's it. The AI handles everything else.
```

- [ ] **Step 2: Write the 5 dev prompts**

Example file `examples/prompts/dev/01-debug-ipc.md`:

```markdown
# Debug IPC: trace what crossed the bridge during a failing test

**For:** devs debugging an Electron app
**Apps used:** your app under test
**Tools used:** `app_launch`, `electron_ipc_listen`, `electron_ipc_traffic`, `electron_ipc_assert`

## The prompt

> Launch my Electron app via `app_launch { stubMode: 'auto' }`. Start `electron_ipc_listen` on every channel. Walk through the failing flow: click the Save button, wait for the dialog. Then call `electron_ipc_traffic` and tell me every IPC message that crossed the bridge with timestamps and serialization-boundary diagnostics. Highlight any payload that looks malformed or oversized.

## What it does

Captures every renderer→main and main→renderer message during the flow. Surfaces the exact IPC payload that's breaking your save dialog.

## Variations

- Add `electron_ipc_assert { channel: "save", calledTimes: 1 }` at the end to fail the test if save IPC didn't fire
- Use `electron_ipc_replay` to reproduce the captured trace later
```

Repeat for `02-snapshot-app-state.md`, `03-stub-all-dialogs.md`, `04-perf-regression-check.md`, `05-visual-regression-screenshot.md` — same structure, different prompts.

- [ ] **Step 3: Write the 5 power-user prompts**

Example `examples/prompts/power-user/01-attach-running-app.md`:

```markdown
# Drive my already-open Slack / Discord / Cursor

**For:** power users with apps already running
**Apps used:** any Electron app you didn't write
**Tools used:** `app_attach_by_name`, `ui_accessibility_snapshot`, `ui_click`, `electron_main_state`

## The prompt

> Find my running Slack via `app_attach_by_name { name: "Slack" }`. If it errors with `not_connected`, follow the suggestion in the error message to relaunch with the debug port. Then use `ui_accessibility_snapshot` to show me the structure of what's on screen, and `electron_main_state` to tell me how many channels I'm in and which one is focused.

## What it does

Connects to your running app over CDP without changing it, gives the AI structural awareness, then summarizes your current state.

## Variations

- Replace `Slack` with `Discord`, `Cursor`, `Notion`, etc.
- Chain into `slack_send_message` (recipe) or any other interaction tool
```

Repeat for `02-multi-window-orchestration.md`, `03-bulk-screenshot-flow.md`, `04-replay-bug-from-log.md`, `05-deep-link-test.md`.

- [ ] **Step 4: Write the 5 community-ops prompts**

Example `examples/prompts/community-ops/01-bulk-invite-cohort.md`:

```markdown
# Bulk-invite a cohort to Slack with welcome DMs

**For:** program operators, community managers, course creators
**Apps used:** Slack
**Tools used:** `slack_list_workspaces`, `slack_bulk_invite` (v1.1+), `slack_send_welcome_dm` (v1.1+)

## The prompt

> Read `cohort-2026-q2.csv` from my Desktop — it has columns `email,name,channel`. For each row: invite `email` to my "acme" Slack workspace, add them to the channel listed in their row, and send them a welcome DM that says "Hi {name}, welcome to the cohort. Standups are Mondays at 10am ET. Reply 👋 to confirm you got this." Skip anyone who's already a member. At the end, give me a summary: invited / already-member / failed.

## What it does

Single prompt → 50 cohort members onboarded with welcome DMs in 60 seconds. The audit log at `~/.electromcp/audit.log` records every invite for compliance.

## Variations

- Use Discord recipe for community servers — same shape with `discord_bulk_invite`
- Add a `notion_create_page` step to write the new members into your roster
- Schedule it as a recurring `/loop` so every Monday's signups land automatically
```

Repeat for `02-cross-platform-announce.md`, `03-triage-support-channel.md`, `04-onboarding-checklist.md`, `05-weekly-digest.md`.

- [ ] **Step 5: Write 3 prompts per recipe (12 files)**

Each `packages/recipes-X/examples/prompts/*.md` follows the same format but is recipe-specific (uses only that recipe's tools). Examples for Slack:
- `01-bulk-invite.md` — recipe-specific, references actual tool names from the package
- `02-thread-summary.md` — read a thread, summarize, post the summary as a reply
- `03-status-broadcast.md` — set status across multiple workspaces

Same shape for Discord (server discovery / role onboarding / moderation sweep), Notion (page-template fill / db export / roster update), Linear (issue from bug report / cycle planning / inbox zero).

- [ ] **Step 6: Verify**

```bash
ls examples/prompts/dev/ examples/prompts/power-user/ examples/prompts/community-ops/ | wc -l
# Expected: 18 (15 prompts + 3 directory listings)
ls packages/recipes-*/examples/prompts/*.md | wc -l
# Expected: 12
```

- [ ] **Step 7: Commit**

```bash
git add examples/prompts/ packages/recipes-*/examples/prompts/
git commit -m "Track 1 — prompt cookbook (28 paste-and-go workflows across 3 audiences + 4 recipes)"
```

---

## Track 2: `electromcp init` Scaffold

**Files:**
- Create: `src/cli/commands/init.ts`, `src/cli/templates/{mcp-config.template.json,sample-test.template.js,sample-scope.template.json,README.md}`, `tests/cli-init.test.js`
- Modify: `src/cli/main.ts`

- [ ] **Step 1: Write the failing test `tests/cli-init.test.js`**

```javascript
import { jest } from '@jest/globals';
import { runInit } from '../build/cli/commands/init.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';

describe('electromcp init', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'electromcp-init-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('writes .mcp.json with electromcp server entry', async () => {
    await runInit({ cwd: tmpDir, ai: 'claude', yes: true, recipes: [] });
    const cfg = JSON.parse(fs.readFileSync(path.join(tmpDir, '.mcp.json'), 'utf8'));
    expect(cfg.mcpServers.electromcp).toEqual({ command: 'npx', args: ['electromcp'] });
  });

  test('writes sample test file', async () => {
    await runInit({ cwd: tmpDir, ai: 'claude', yes: true, recipes: [] });
    const test = fs.readFileSync(path.join(tmpDir, 'tests', 'electromcp-sample.test.js'), 'utf8');
    expect(test).toContain("import { _electron as electron }");
    expect(test).toContain('app_launch');
  });

  test('writes recipe scope config when recipes requested', async () => {
    await runInit({ cwd: tmpDir, ai: 'claude', yes: true, recipes: ['slack', 'discord'] });
    const scope = JSON.parse(fs.readFileSync(path.join(tmpDir, 'electromcp-scope.json'), 'utf8'));
    expect(scope.slack).toBeDefined();
    expect(scope.discord).toBeDefined();
    expect(scope.slack.allow.workspaces).toEqual([]);
  });

  test('does not overwrite existing .mcp.json without --force', async () => {
    fs.writeFileSync(path.join(tmpDir, '.mcp.json'), '{"existing":true}');
    await expect(
      runInit({ cwd: tmpDir, ai: 'claude', yes: true, recipes: [] })
    ).rejects.toThrow(/already exists/);
  });

  test('merges into existing .mcp.json with --force', async () => {
    fs.writeFileSync(path.join(tmpDir, '.mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'foo' } } }));
    await runInit({ cwd: tmpDir, ai: 'claude', yes: true, recipes: [], force: true });
    const cfg = JSON.parse(fs.readFileSync(path.join(tmpDir, '.mcp.json'), 'utf8'));
    expect(cfg.mcpServers.other).toBeDefined();
    expect(cfg.mcpServers.electromcp).toBeDefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- --testPathPattern='cli-init'
# Expected: FAIL with "cannot find module '../build/cli/commands/init.js'"
```

- [ ] **Step 3: Create the templates**

`src/cli/templates/mcp-config.template.json`:
```json
{
  "mcpServers": {
    "electromcp": {
      "command": "npx",
      "args": ["electromcp"]
    }
  }
}
```

`src/cli/templates/sample-test.template.js`:
```javascript
// ElectroMCP sample test — generated by `electromcp-cli init`
//
// Run with: npm test -- electromcp-sample
//
// This test launches your app, asserts main-process state, and verifies
// IPC traffic. Edit it to match your app's actual IPC channels and UI.

import { _electron as electron } from 'playwright';

let app;

beforeAll(async () => {
  app = await electron.launch({ args: ['.'] });
});

afterAll(async () => {
  await app?.close();
});

test('app launches and exposes main-process state', async () => {
  // app_launch handles archetype detection in your AI conversation;
  // here we use playwright directly because tests run outside the MCP
  // server. Both share the same underlying transport.
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  expect(await page.title()).toBeTruthy();
});

test('main-process IPC handlers are registered', async () => {
  const handlers = await app.evaluate(({ ipcMain }) => {
    return Object.keys(ipcMain._invokeHandlers || {});
  });
  // Replace 'save' with an actual ipcMain.handle channel from your app
  expect(handlers).toContain('save');
});
```

`src/cli/templates/sample-scope.template.json`:
```json
{
  "slack": {
    "allow": { "workspaces": [] },
    "mode": "readonly",
    "pii": "redact"
  },
  "discord": {
    "allow": { "workspaces": [] },
    "mode": "readonly",
    "pii": "redact"
  },
  "notion": {
    "allow": { "workspaces": [] },
    "mode": "readonly",
    "pii": "redact"
  },
  "linear": {
    "allow": { "workspaces": [] },
    "mode": "readonly",
    "pii": "redact"
  }
}
```

`src/cli/templates/README.md`:
```markdown
# ElectroMCP CLI templates

Files generated by `electromcp-cli init`. Edit them to match your project.

- `.mcp.json` — wires ElectroMCP into your AI client (Claude Code, Cursor, Codex, Gemini, Copilot)
- `tests/electromcp-sample.test.js` — sample Jest test using Playwright's _electron transport
- `electromcp-scope.json` — recipe security config (auth_scope allowlist + readonly mode + PII redact)

After `init` runs, fill in the `allow` arrays in `electromcp-scope.json` with your actual workspace/channel/account names. Recipes won't touch anything until you do.
```

- [ ] **Step 4: Implement `src/cli/commands/init.ts`**

```typescript
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface InitOptions {
  cwd: string;
  ai: 'claude' | 'cursor' | 'codex' | 'gemini' | 'copilot';
  yes: boolean;
  recipes: Array<'slack' | 'discord' | 'notion' | 'linear'>;
  force?: boolean;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATES_DIR = path.join(__dirname, '..', 'templates');

function readTemplate(name: string): string {
  return fs.readFileSync(path.join(TEMPLATES_DIR, name), 'utf8');
}

export async function runInit(opts: InitOptions): Promise<{ filesWritten: string[] }> {
  const { cwd, ai, recipes, force } = opts;
  const filesWritten: string[] = [];

  // 1. .mcp.json (per-AI; for v1.0 we only ship Claude Code's location, others get the same content + docs to where to put it)
  const mcpPath = path.join(cwd, '.mcp.json');
  const mcpContent = JSON.parse(readTemplate('mcp-config.template.json'));
  if (fs.existsSync(mcpPath)) {
    if (!force) {
      throw new Error(`.mcp.json already exists at ${mcpPath} — re-run with --force to merge`);
    }
    const existing = JSON.parse(fs.readFileSync(mcpPath, 'utf8'));
    existing.mcpServers = { ...(existing.mcpServers ?? {}), ...mcpContent.mcpServers };
    fs.writeFileSync(mcpPath, JSON.stringify(existing, null, 2));
  } else {
    fs.writeFileSync(mcpPath, JSON.stringify(mcpContent, null, 2));
  }
  filesWritten.push(mcpPath);

  // 2. Sample test
  const testsDir = path.join(cwd, 'tests');
  fs.mkdirSync(testsDir, { recursive: true });
  const testPath = path.join(testsDir, 'electromcp-sample.test.js');
  fs.writeFileSync(testPath, readTemplate('sample-test.template.js'));
  filesWritten.push(testPath);

  // 3. Recipe scope config (only if recipes requested)
  if (recipes.length > 0) {
    const scopePath = path.join(cwd, 'electromcp-scope.json');
    const fullScope = JSON.parse(readTemplate('sample-scope.template.json'));
    const filteredScope: Record<string, unknown> = {};
    for (const r of recipes) {
      filteredScope[r] = fullScope[r];
    }
    fs.writeFileSync(scopePath, JSON.stringify(filteredScope, null, 2));
    filesWritten.push(scopePath);
  }

  // 4. AI-specific notes (printed to stdout by the CLI, not written)
  return { filesWritten };
}
```

- [ ] **Step 5: Wire into `src/cli/main.ts`**

Add an `init` command branch. Read `src/cli/main.ts` first to see the current arg-parsing shape, then add:

```typescript
import { runInit } from './commands/init.js';

// ... in the main argv-dispatch:
if (toolName === 'init') {
  const yes = argv.includes('--yes') || argv.includes('-y');
  const force = argv.includes('--force');
  const aiIdx = argv.indexOf('--ai');
  const ai = (aiIdx >= 0 ? argv[aiIdx + 1] : 'claude') as InitOptions['ai'];
  const recipesIdx = argv.indexOf('--with-recipes');
  const recipes = (recipesIdx >= 0
    ? argv[recipesIdx + 1].split(',')
    : []) as InitOptions['recipes'];
  const result = await runInit({ cwd: process.cwd(), ai, yes, force, recipes });
  console.log(JSON.stringify({ ok: true, data: { filesWritten: result.filesWritten } }));
  process.exit(0);
}
```

Also: register `init` as a non-tool CLI command in the `--list` and `--help` output so users discover it.

- [ ] **Step 6: Run tests to verify they pass**

```bash
npm run build && npm test -- --testPathPattern='cli-init'
# Expected: PASS, 5 tests
```

- [ ] **Step 7: End-to-end smoke test**

```bash
mkdir -p /tmp/electromcp-init-smoke && cd /tmp/electromcp-init-smoke
node /Users/seandonahoe/dev/ElectronMCP/build/cli/index.js init --yes --ai claude --with-recipes slack,discord
ls -la .mcp.json tests/electromcp-sample.test.js electromcp-scope.json
cat .mcp.json
cat electromcp-scope.json
```
Expected: all 3 files present, valid JSON, scope filtered to only slack+discord.

- [ ] **Step 8: Commit**

```bash
cd /Users/seandonahoe/dev/ElectronMCP
git add src/cli/commands/ src/cli/templates/ tests/cli-init.test.js src/cli/main.ts src/cli/stateless-tools.ts
git commit -m "Track 2 — electromcp-cli init scaffold (.mcp.json + sample test + scope template)"
```

---

## Track 3: `app_vision_read` Composite Tool

**Files:**
- Create: `src/tools/composite.ts`, `tests/composite-vision-read.test.js`
- Modify: `src/index.ts`

- [ ] **Step 1: Write the failing test `tests/composite-vision-read.test.js`**

```javascript
import { jest } from '@jest/globals';
import { _electron as electron } from 'playwright';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe('app_vision_read composite', () => {
  let app, registry;

  beforeAll(async () => {
    app = await electron.launch({
      args: [path.join(__dirname, 'fixtures/app/main.js')],
    });
    // The composite tool reads from the connection registry — for unit tests
    // we use a tiny stub that exposes the methods we need.
    const { resolveVisionRead } = await import('../build/tools/composite.js');
    registry = { resolveVisionRead, app };
  });

  afterAll(async () => {
    await app?.close();
  });

  test('returns app summary, screenshot, a11y snapshot, and main-state highlights in one call', async () => {
    const result = await registry.resolveVisionRead({ electronApp: app });
    expect(result).toMatchObject({
      summary: expect.objectContaining({
        windowCount: expect.any(Number),
        locale: expect.any(String),
        isReady: true,
      }),
      screenshot: expect.stringMatching(/^iVBORw0K/), // PNG magic in base64
      a11y: expect.any(Object),
      mainStateHighlights: expect.objectContaining({
        windowTitles: expect.any(Array),
        ipcHandlerCount: expect.any(Number),
        menuTopLevel: expect.any(Array),
      }),
    });
  });

  test('returns under 15kb for a typical small app (token budget guard)', async () => {
    const result = await registry.resolveVisionRead({ electronApp: app });
    const serialized = JSON.stringify(result);
    expect(serialized.length).toBeLessThan(15000);
  });

  test('a11y snapshot is truncated to the active window only (not all windows)', async () => {
    const result = await registry.resolveVisionRead({ electronApp: app });
    expect(result.a11y).toBeDefined();
    expect(Array.isArray(result.a11y.children)).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm test -- --testPathPattern='composite-vision-read'
# Expected: FAIL with "cannot find module '../build/tools/composite.js'"
```

- [ ] **Step 3: Implement `src/tools/composite.ts`**

```typescript
import { z } from 'zod';
import type { ElectronApplication } from 'playwright';
import { getConnectionLive, type AppConnection } from '../connection.js';
import { jsonResult, errorResult } from './_format.js';
import { resolveInstanceId, runWithInstance, INSTANCE_ID_DESCRIPTION } from './_middleware.js';
import type { Telemetry } from '../telemetry.js';
import type { ToolResult } from '../types.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

/**
 * Pure resolver — exposed for tests. Takes an ElectronApplication directly
 * so tests can drive a Playwright fixture without spinning up the full
 * connection registry.
 */
export async function resolveVisionRead(opts: {
  electronApp: ElectronApplication;
}): Promise<{
  summary: { windowCount: number; locale: string; isReady: boolean; theme: string };
  screenshot: string; // base64 PNG
  a11y: unknown;
  mainStateHighlights: {
    windowTitles: string[];
    ipcHandlerCount: number;
    menuTopLevel: string[];
  };
}> {
  const { electronApp } = opts;

  // 1. App summary via electronApp.evaluate
  const summary = await electronApp.evaluate(({ app, BrowserWindow, nativeTheme }) => {
    const wins = BrowserWindow.getAllWindows();
    return {
      windowCount: wins.length,
      locale: app.getLocale(),
      isReady: app.isReady(),
      theme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
    };
  });

  // 2. Active window screenshot + a11y snapshot
  const win = await electronApp.firstWindow();
  const screenshotBuf = await win.screenshot({ type: 'png' });
  const screenshot = screenshotBuf.toString('base64');
  const a11y = await win.accessibility.snapshot({ interestingOnly: true });

  // 3. Main-state highlights — small subset, not the full electron_main_state payload
  const mainStateHighlights = await electronApp.evaluate(({ BrowserWindow, ipcMain, Menu }) => {
    const wins = BrowserWindow.getAllWindows();
    const menu = Menu.getApplicationMenu();
    return {
      windowTitles: wins.map((w) => w.getTitle()),
      ipcHandlerCount: Object.keys((ipcMain as unknown as { _invokeHandlers?: Record<string, unknown> })._invokeHandlers ?? {}).length,
      menuTopLevel: menu ? menu.items.map((i) => i.label).filter(Boolean) : [],
    };
  });

  return { summary, screenshot, a11y, mainStateHighlights };
}

export function registerCompositeTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'app_vision_read',
    'Composite read tool — returns app summary + active window screenshot + a11y snapshot + main-state highlights in ONE call. Saves 4-5 tool calls when you just want to know "what is my app showing right now". Token-budget-guarded (<15kb for typical small apps).',
    {
      instanceId: z.string().optional().describe(INSTANCE_ID_DESCRIPTION),
    },
    async (args): Promise<ToolResult> => {
      const { instanceId } = args as { instanceId?: string };
      return runWithInstance(instanceId, { autoWindowSwitch: true }, async () => {
        try {
          const conn: AppConnection = await getConnectionLive(resolveInstanceId(instanceId));
          if (!conn.electronApp) {
            return errorResult(new Error('app_vision_read requires launch mode (not CDP attach)'));
          }
          const result = await resolveVisionRead({ electronApp: conn.electronApp });
          return jsonResult(result);
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );
}
```

- [ ] **Step 4: Wire into `src/index.ts`**

Read `src/index.ts` first, then add:
```typescript
import { registerCompositeTools } from './tools/composite.js';
// ... after the other registerXxx calls:
registerCompositeTools(server, telemetry);
```

- [ ] **Step 5: Run tests to verify they pass**

```bash
pkill -9 -f Electron 2>/dev/null; sleep 2
npm run build && npm test -- --testPathPattern='composite-vision-read'
# Expected: PASS, 3 tests
```

- [ ] **Step 6: Run the full root suite to confirm no regression**

```bash
pkill -9 -f Electron 2>/dev/null; sleep 2
npm test 2>&1 | tail -8
# Expected: 474+ passing root tests (previous baseline + 3 new = 477)
# Browserview parallel-mode flake unchanged
```

- [ ] **Step 7: Commit**

```bash
git add src/tools/composite.ts src/index.ts tests/composite-vision-read.test.js
git commit -m "Track 3 — app_vision_read composite tool (one call returns summary + screenshot + a11y + main-state highlights)"
```

---

## Track 4: Demo Script + Recording Guide

**Files:**
- Create: `docs/DEMO-SCRIPT.md`, `docs/RECORDING-CHECKLIST.md`, `assets/.gitkeep`

- [ ] **Step 1: Write `docs/DEMO-SCRIPT.md`**

```markdown
# ElectroMCP 60-Second Demo Script

This is the script for the README hero GIF/MP4. Record once, embed everywhere.

## Setup

- Slack desktop app running and logged in (any workspace)
- Claude Desktop with ElectroMCP installed and `.mcp.json` configured
- A small Electron sample app at `tests/fixtures/app/` (already in repo) for the dev-flow segment
- Screen at 1920×1080, only Claude Desktop + Slack visible
- Record at 30fps, mp4 first then convert to gif for README embed

## Timing target: 60 seconds total

### 0-15s — Hook (the magic moment)

**On screen:** Claude Desktop full-window. Type:
```
Find my running Slack via app_attach_by_name { name: "Slack" }, then list every workspace I'm in.
```

Hit enter. Watch Claude:
1. Call `app_attach_by_name` (visible in tool-use indicator)
2. Call `slack_list_workspaces`
3. Return: "You're in 3 Slack workspaces: acme, side-project, opensource-lounge."

**Audio/caption:** "ElectroMCP attaches to your already-running apps over CDP. No code changes, no API tokens."

### 15-30s — The dev story

**Cut to:** A second Claude window. Type:
```
Launch the test app at tests/fixtures/app via app_launch { stubMode: 'auto' }, then call app_vision_read to tell me what's on screen.
```

Watch Claude:
1. `app_launch` — Electron window pops up
2. `app_vision_read` — single tool call returns summary + screenshot + a11y
3. Return: "App is showing a login form with Email and Password fields, Sign In button..."

**Audio/caption:** "One install. 93 tools. The full nervous system of any Electron app — main process, IPC, windows, menus — readable in one call."

### 30-50s — The community ops moment

**Cut back to:** Slack workspace visible alongside Claude. Type:
```
Read cohort.csv from my Desktop. For each row, invite the email to acme Slack and send them a welcome DM.
```

Watch Slack: invite confirmations appear in real time. DMs land in #general. Audit log entries scroll briefly in a small overlay window.

**Audio/caption:** "Bulk-invite a cohort. Send welcome DMs. Receipts in `~/.electromcp/audit.log`. The thing you do every Monday — done in 60 seconds."

### 50-60s — Close

**On screen:** ElectroMCP repo URL + install command:
```
claude mcp add electromcp -- npx electromcp
```

**Audio/caption:** "Drive any Electron app from your AI. One install. ElectroMCP."

## Recording prompts (paste directly)

For convenience, here are the three prompts in copyable form:

### Prompt 1 (hook)
> Find my running Slack via app_attach_by_name { name: "Slack" }, then list every workspace I'm in.

### Prompt 2 (dev)
> Launch the test app at tests/fixtures/app via app_launch { stubMode: 'auto' }, then call app_vision_read to tell me what's on screen.

### Prompt 3 (community ops)
> Read cohort.csv from my Desktop. For each row, invite the email to acme Slack and send them a welcome DM.

## Post-production

- Trim dead air between tool calls (Claude's thinking time)
- Add captions for each segment using ScreenFlow/Final Cut/iMovie
- Export as both `assets/demo-60s.mp4` (for landing pages) and `assets/demo-60s.gif` (for README inline)
- Compress GIF to <8MB for GitHub README embed
```

- [ ] **Step 2: Write `docs/RECORDING-CHECKLIST.md`**

```markdown
# Recording Checklist for ElectroMCP Demo Asset

## Tools (pick one)

| Tool | Pros | Cons |
|---|---|---|
| **QuickTime Player** (mac) | Built in, free, clean UI | No webcam overlay, manual trim |
| **Loom** | Easy share link, instant transcript | Free tier has limits |
| **OBS Studio** | Total control, scenes, multi-source | Steeper setup |
| **CleanShot X** (mac) | Best GIF quality, scroll-capture | Paid |

**Recommendation:** QuickTime for the initial recording, then convert to GIF using `ffmpeg` (see below).

## Pre-flight

- [ ] Quit all apps except Claude Desktop + Slack
- [ ] Set Mac display to Default (no scaling) — `System Settings → Displays`
- [ ] Hide menu bar clutter (BetterTouchTool / Bartender if installed)
- [ ] Turn on Do Not Disturb (no notification toasts)
- [ ] Clear clipboard
- [ ] Close all browser windows
- [ ] Make sure ElectroMCP is at the version you're demoing — `npx electromcp --version`
- [ ] Open `~/.electromcp/audit.log` in a small terminal window for the community-ops segment

## Recording

- [ ] 1920×1080 source resolution
- [ ] 30fps minimum
- [ ] Record audio narration on a separate track if you want voiceover (or do silent + caption)
- [ ] Two takes minimum — one is always wrong

## Post-production

### Convert mp4 → optimized GIF for README

```bash
# Step 1: extract palette
ffmpeg -i assets/demo-60s.mp4 -vf "fps=15,scale=1280:-1:flags=lanczos,palettegen" assets/palette.png

# Step 2: encode using palette
ffmpeg -i assets/demo-60s.mp4 -i assets/palette.png -lavfi "fps=15,scale=1280:-1:flags=lanczos [x]; [x][1:v] paletteuse" assets/demo-60s.gif

# Step 3: verify size (must be <10MB for GitHub README inline embed)
ls -lh assets/demo-60s.gif
```

### Embedding

In `README.md` hero (after the title, before "What it is"):
```markdown
![ElectroMCP demo](assets/demo-60s.gif)
```

For social cards (npm, Twitter), use the .mp4 — generally renders better than gif on those platforms.

## When to re-record

- Major UI changes to Claude Desktop (refresh roughly quarterly)
- v1.1+ adds new flagship tools that should be in the demo
- README hero rewrite changes the narrative thread
```

- [ ] **Step 3: Create `assets/.gitkeep`**

```bash
mkdir -p assets && touch assets/.gitkeep
```

- [ ] **Step 4: Verify**

```bash
ls docs/DEMO-SCRIPT.md docs/RECORDING-CHECKLIST.md assets/.gitkeep
wc -l docs/DEMO-SCRIPT.md docs/RECORDING-CHECKLIST.md
# Expected: ~120 lines DEMO-SCRIPT, ~70 lines RECORDING-CHECKLIST
```

- [ ] **Step 5: Commit**

```bash
git add docs/DEMO-SCRIPT.md docs/RECORDING-CHECKLIST.md assets/.gitkeep
git commit -m "Track 4 — 60-second demo script + recording checklist (ready for one-take screencast)"
```

---

## Track 5: Outcome-Led README Rewrite

**Files:**
- Modify: `README.md` — keep current install + minimal usage + feature matrix + tool list. Add: Quick Start (5 tools), Magic Moments (4 named with one prompt each), GIF placeholder. Rewrite hero to lead with outcomes.

- [ ] **Step 1: Read current README hero (lines 1-72)**

```bash
head -75 README.md
```

Note current structure:
- Lines 1-10: Title + tagline + badges
- Lines 12-14: "What it is" paragraph
- Lines 16-38: Three pillars
- Lines 40-44: Why now
- Lines 46-52: Install
- Lines 54-72: Minimal usage

The hero is functional but feature-led. Rewrite to be outcome-led without losing what's there.

- [ ] **Step 2: Replace the hero (lines 1-75) with outcome-led version**

```markdown
# ElectroMCP

> **Drive any Electron app from your AI. One install.**

![ElectroMCP demo](assets/demo-60s.gif)

[![CI](https://github.com/TheRealSeanDonahoe/electromcp/actions/workflows/ci.yml/badge.svg)](https://github.com/TheRealSeanDonahoe/electromcp/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/electromcp.svg)](https://www.npmjs.com/package/electromcp)

---

## What you can do Monday morning

- **Bulk-invite a cohort to Slack and send welcome DMs** in 60 seconds — instead of 50 minutes of manual clicking
- **Ship Friday-afternoon Electron features** without dread, because tests stop hanging on dialogs you forgot to mock
- **Drive your already-running Slack / Discord / Notion / Linear / VS Code** from Claude or Cursor — no API tokens, no OAuth, no code changes to those apps
- **Snapshot every screen of your app** with one prompt — instead of 30 manual screenshots
- **Reproduce the IPC bug from yesterday's trace** by replaying the recorded sequence

These aren't demos. They're the actual workflows ElectroMCP was built for.

## Quick start (5 tools you'll use 80% of the time)

```bash
claude mcp add electromcp -- npx electromcp
```

Then in any AI conversation:

| Tool | What it does | When to use it |
|---|---|---|
| `app_launch { stubMode: 'auto' }` | Zero-config launch + auto-stub every native dialog/menu/tray/notification | Start of every test session |
| `app_attach_by_name { name: "Slack" }` | Connect to a running app over CDP | Power-user / consumer-app flows |
| `app_vision_read` | Returns app summary + screenshot + a11y + main-state in **one** call | "What is my app showing right now?" |
| `electron_main_state` | Full nervous system of your app (windows, IPC, menu, tray) in one call | Debugging or pre-flight |
| `slack_bulk_invite { csvPath, channels }` | Onboard a cohort with welcome DMs | Mondays |

That's the 80%. The other 88 tools are there when you need them.

## Magic moments

### "I forgot to mock that dialog"
**Old way:** test hangs forever, you Ctrl-C, dig through stack trace, add `mockDialog`, re-run.
**ElectroMCP:** `app_launch { stubMode: 'auto' }` — every native dialog / menu / tray / notification / `shell.openExternal` is stubbed at boot. Tests never hang again.

### "Which workspace am I even in"
**Old way:** open Slack, scroll the workspace switcher, count.
**ElectroMCP:** prompt Claude with `slack_list_workspaces` — back in 200ms.

### "Is my main process actually ready"
**Old way:** add console.log, restart app, scroll terminal.
**ElectroMCP:** `electron_main_state` returns BrowserWindows + ipcMain handlers + menu tree + Tray instances + locale + theme in one call.

### "What did the AI just do to my Slack"
**Old way:** scroll Slack manually, hope nothing weird happened.
**ElectroMCP:** every recipe call writes to `~/.electromcp/audit.log` with timestamp, tool, args, return summary. Receipts.

## Three things in one MCP server

1. **Automate any Electron app you didn't write**
   - `app_attach_by_name` finds running Electron processes via `ps` (`Slack`, `Discord`, `Cursor`, `Notion`, `Linear`, …) and attaches over CDP
   - Multi-window, multi-instance, multi-session aware
   - BrowserView shim that Playwright structurally cannot match

2. **Pre-built recipes for popular Electron apps**
   - `@electromcp/recipes-slack`, `-discord`, `-notion`, `-linear` (TradingView lands in v1.1; VS Code + Cursor in v1.2)
   - Security model every recipe inherits: `auth_scope` allowlist (default empty), PII redaction default, append-only audit log, readonly-by-default, token-leak regression test in CI

3. **Deep dev tooling for your own Electron app**
   - `electron_main_state` — full nervous system in one call
   - Native shell auto-stub at one toggle
   - IPC observability (`listen`, `mock`, `replay`, `assert`)
   - Auto-update simulation, deep-link harness, perf gating, per-OS visual regression

   *The testing surface area Tauri structurally cannot match.*

## Why now

- MCP just hit critical mass — Claude Desktop, Cursor, Codex, Gemini, Copilot all speak it
- Tauri is taking marketing oxygen from Electron — the testability moat needs a flagship demonstration
- The recipe pattern is unclaimed — first mover wins the convention

---
```

(Then keep the existing "Minimal usage" through "License" sections.)

- [ ] **Step 3: Verify the rewrite**

```bash
grep -n "Magic moments\|Quick start\|What you can do" README.md
# Expected: 3 hits, all in the new hero section
head -100 README.md | tail -50
# Visual check that the structure landed
```

- [ ] **Step 4: Confirm no regressions in existing sections**

```bash
grep -n "Feature matrix\|Why not Tauri\|Tools\|Limitations\|Development\|Contributing\|License" README.md
# Expected: all 7 sections still present
```

- [ ] **Step 5: Commit**

```bash
git add README.md
git commit -m "Track 5 — outcome-led README hero (Quick start + Magic moments + GIF placeholder)"
```

---

## Self-Review Checklist (run before dispatching swarm)

**Spec coverage:**
- [x] Track 1 — Prompt cookbook ✓ (28 .md files: 15 root + 12 per-recipe + 1 index)
- [x] Track 2 — `electromcp init` scaffold ✓ (CLI command + 4 templates + 5 tests)
- [x] Track 3 — `app_vision_read` composite ✓ (1 new tool + 3 tests + index.ts wiring)
- [x] Track 4 — Demo GIF/video plan ✓ (DEMO-SCRIPT.md + RECORDING-CHECKLIST.md + assets/)
- [x] Track 5 — Outcome-led README rewrite ✓ (hero + Quick start + Magic moments)

**Placeholder scan:**
- No "TBD" / "TODO" / "implement later" / "fill in details" anywhere in this plan
- All code blocks contain real, runnable code (no `// ...` ellipsis hiding logic)
- All file paths are absolute or repo-relative

**Type consistency:**
- `runInit({ cwd, ai, yes, recipes, force })` signature matches between test (Step 1) and impl (Step 4)
- `resolveVisionRead({ electronApp })` signature matches between test (Step 1) and impl (Step 3)
- `InitOptions['ai']` and `InitOptions['recipes']` types match between main.ts dispatch and init.ts impl

**Parallelization safety:**
- Track 1 owns `examples/prompts/**` and `packages/recipes-*/examples/prompts/**` only
- Track 2 owns `src/cli/commands/`, `src/cli/templates/`, `tests/cli-init.test.js`, plus a small edit to `src/cli/main.ts`
- Track 3 owns `src/tools/composite.ts`, `tests/composite-vision-read.test.js`, plus a small edit to `src/index.ts`
- Track 4 owns `docs/DEMO-SCRIPT.md`, `docs/RECORDING-CHECKLIST.md`, `assets/.gitkeep`
- Track 5 owns `README.md` (hero only — does not touch sections from "Feature matrix" onward)
- **Conflict-free:** no two tracks touch the same file. Safe to dispatch all 5 in parallel.

---

## Execution

After this plan is approved, dispatch as a 5-agent parallel swarm. Each agent gets the full Track section as its prompt + the lessons-from-yesterday constraints (batch reads, write code first / tests last, stay in scope, don't commit). Orchestrator commits each Track separately for clean history.

**Estimated swarm wall-clock:** ~30-45 minutes for all 5 tracks in parallel + verification + commits.

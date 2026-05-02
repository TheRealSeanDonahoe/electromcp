// ---------------------------------------------------------------------------
// `electromcp-cli init` — scaffold a new project (Track 2 — v1.0)
// ---------------------------------------------------------------------------
//
// Drops three files into <cwd>:
//   .mcp.json                              — wires ElectroMCP into the AI client
//   tests/electromcp-sample.test.js        — runnable Playwright + Jest sample
//   electromcp-scope.json                  — recipe scope, only if recipes asked
//
// Templates are imported as TypeScript string constants so a `tsc` build is
// sufficient — no copy-templates-to-build step. See `templates/README.md`.
//
// Refusal contract: existing .mcp.json blocks the run unless `force: true`,
// in which case the new electromcp server entry is merged into the existing
// `mcpServers` map (other entries preserved). Sample test and scope file
// always overwrite — the user opted in by re-running `init`.
// ---------------------------------------------------------------------------

import * as fs from 'node:fs';
import * as path from 'node:path';

import { MCP_CONFIG_TEMPLATE } from '../templates/mcp-config.template.js';
import { SAMPLE_TEST_TEMPLATE } from '../templates/sample-test.template.js';
import { SAMPLE_SCOPE_TEMPLATE } from '../templates/sample-scope.template.js';

export type SupportedAi = 'claude' | 'cursor' | 'codex' | 'gemini' | 'copilot';
export type SupportedRecipe = 'slack' | 'discord' | 'notion' | 'linear';

export interface InitOptions {
  cwd: string;
  ai: SupportedAi;
  yes: boolean;
  recipes: SupportedRecipe[];
  force?: boolean;
}

export interface InitResult {
  filesWritten: string[];
}

interface McpConfigShape {
  mcpServers?: Record<string, unknown>;
  [key: string]: unknown;
}

export async function runInit(opts: InitOptions): Promise<InitResult> {
  const { cwd, recipes, force } = opts;
  const filesWritten: string[] = [];

  // ---- 1. .mcp.json -------------------------------------------------------
  const mcpPath = path.join(cwd, '.mcp.json');
  const mcpContent = JSON.parse(MCP_CONFIG_TEMPLATE) as McpConfigShape;

  if (fs.existsSync(mcpPath)) {
    if (!force) {
      throw new Error(
        `.mcp.json already exists at ${mcpPath} — re-run with --force to merge`,
      );
    }
    // Merge: preserve any existing mcpServers entries, layer ours on top.
    let existing: McpConfigShape;
    try {
      existing = JSON.parse(fs.readFileSync(mcpPath, 'utf8')) as McpConfigShape;
    } catch (err) {
      throw new Error(
        `existing .mcp.json at ${mcpPath} is not valid JSON: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    if (existing === null || typeof existing !== 'object' || Array.isArray(existing)) {
      throw new Error(
        `existing .mcp.json at ${mcpPath} must be a JSON object`,
      );
    }
    existing.mcpServers = {
      ...(existing.mcpServers ?? {}),
      ...(mcpContent.mcpServers ?? {}),
    };
    fs.writeFileSync(mcpPath, JSON.stringify(existing, null, 2) + '\n');
  } else {
    fs.writeFileSync(mcpPath, JSON.stringify(mcpContent, null, 2) + '\n');
  }
  filesWritten.push(mcpPath);

  // ---- 2. Sample test -----------------------------------------------------
  const testsDir = path.join(cwd, 'tests');
  fs.mkdirSync(testsDir, { recursive: true });
  const testPath = path.join(testsDir, 'electromcp-sample.test.js');
  fs.writeFileSync(testPath, SAMPLE_TEST_TEMPLATE);
  filesWritten.push(testPath);

  // ---- 3. Recipe scope (only if recipes requested) ------------------------
  if (recipes.length > 0) {
    const scopePath = path.join(cwd, 'electromcp-scope.json');
    const fullScope = JSON.parse(SAMPLE_SCOPE_TEMPLATE) as Record<string, unknown>;
    const filteredScope: Record<string, unknown> = {};
    for (const r of recipes) {
      if (fullScope[r] !== undefined) {
        filteredScope[r] = fullScope[r];
      }
    }
    fs.writeFileSync(scopePath, JSON.stringify(filteredScope, null, 2) + '\n');
    filesWritten.push(scopePath);
  }

  return { filesWritten };
}

import { z } from 'zod';
import { spawn } from 'child_process';
import { jsonResult, errorResult } from './_format.js';
import type { Telemetry } from '../telemetry.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

interface RunResult {
  exitCode: number;
  passed: number;
  failed: number;
  total: number;
  duration: number;
  output: string;
}

let _lastResult: RunResult | null = null;

function parseTestOutput(output: string): { passed: number; failed: number; total: number } {
  let passed = 0;
  let failed = 0;
  let total = 0;

  const passedMatch = output.match(/(\d+)\s+passed/i);
  if (passedMatch) passed = parseInt(passedMatch[1], 10);

  const failedMatch = output.match(/(\d+)\s+failed/i);
  if (failedMatch) failed = parseInt(failedMatch[1], 10);

  const totalMatch = output.match(/(\d+)\s+tests?/i);
  if (totalMatch) total = parseInt(totalMatch[1], 10);

  if (total === 0) total = passed + failed;

  return { passed, failed, total };
}

function lastNLines(output: string, n: number): string {
  const lines = output.split('\n');
  return lines.slice(-n).join('\n');
}

function runCommand(command: string | string[], cwd: string, timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve) => {
    const start = Date.now();

    let cmd: string;
    let cmdArgs: string[];
    let useShell: boolean;
    if (Array.isArray(command)) {
      [cmd, ...cmdArgs] = command;
      useShell = false;
    } else {
      [cmd, ...cmdArgs] = command.split(' ');
      useShell = true;
    }

    const chunks: string[] = [];

    const child = spawn(cmd, cmdArgs, { cwd, shell: useShell });

    child.stdout.on('data', (d: Buffer) => chunks.push(d.toString()));
    child.stderr.on('data', (d: Buffer) => chunks.push(d.toString()));

    const timer = setTimeout(() => {
      child.kill();
    }, timeoutMs);

    child.on('close', (code) => {
      clearTimeout(timer);
      const output = chunks.join('');
      const duration = Date.now() - start;
      const { passed, failed, total } = parseTestOutput(output);
      const result: RunResult = {
        exitCode: code ?? 1,
        passed,
        failed,
        total,
        duration,
        output: lastNLines(output, 100),
      };
      _lastResult = result;
      resolve(result);
    });
  });
}

export function registerTestTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'test_run',
    'Run a test command and return pass/fail counts and output.',
    {
      command: z.string(),
      cwd: z.string().optional(),
      timeoutMs: z.number().optional().default(60000),
    },
    async (args) => {
      const { command, cwd, timeoutMs } = args as { command: string; cwd?: string; timeoutMs: number };
      try {
        const result = await runCommand(command, cwd ?? process.cwd(), timeoutMs);
        return jsonResult(result, result.exitCode !== 0);
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'test_run_file',
    'Run tests in a specific file using jest, vitest, or playwright.',
    {
      filePath: z.string(),
      runner: z.enum(['jest', 'vitest', 'playwright']).optional().default('jest'),
      cwd: z.string().optional(),
    },
    async (args) => {
      const { filePath, runner, cwd } = args as { filePath: string; runner: 'jest' | 'vitest' | 'playwright'; cwd?: string };
      try {
        const commands: Record<string, string[]> = {
          jest: ['jest', filePath],
          vitest: ['vitest', 'run', filePath],
          playwright: ['playwright', 'test', filePath],
        };
        const result = await runCommand(commands[runner], cwd ?? process.cwd(), 60000);
        return jsonResult(result, result.exitCode !== 0);
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'test_run_grep',
    'Run tests matching a name pattern using jest or vitest.',
    {
      pattern: z.string(),
      runner: z.enum(['jest', 'vitest']).optional().default('jest'),
      cwd: z.string().optional(),
    },
    async (args) => {
      const { pattern, runner, cwd } = args as { pattern: string; runner: 'jest' | 'vitest'; cwd?: string };
      try {
        const commands: Record<string, string[]> = {
          jest: ['jest', '-t', pattern],
          vitest: ['vitest', 'run', '-t', pattern],
        };
        const result = await runCommand(commands[runner], cwd ?? process.cwd(), 60000);
        return jsonResult(result, result.exitCode !== 0);
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'test_get_results',
    'Return the results from the last test run.',
    {},
    async (_args) => {
      try {
        if (!_lastResult) return jsonResult({ noResults: true });
        return jsonResult(_lastResult);
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

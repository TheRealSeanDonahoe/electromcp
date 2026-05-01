import type { ElectronApplication, Page } from 'playwright';

export type ConnectionMode = 'playwright-launch' | 'cdp-attach';

export interface AppConnection {
  mode: ConnectionMode;
  port?: number;
  electronApp?: ElectronApplication;
  cdpClient?: unknown;
  page: Page;
}

export interface ConsoleEntry {
  type: string;
  text: string;
  timestamp: number;
  process: 'renderer' | 'main';
}

export interface WindowInfo {
  index: number;
  title: string;
  url: string;
  width: number;
  height: number;
  isFocused: boolean;
}

export interface TestResult {
  passed: number;
  failed: number;
  total: number;
  duration: number;
  failures: Array<{ name: string; error: string }>;
  raw: string;
}

export interface ToolResult {
  content: Array<{
    type: 'text' | 'image';
    text?: string;
    data?: string;
    mimeType?: string;
  }>;
  isError?: boolean;
}

// ---------------------------------------------------------------------------
// .mcp.json template (Track 2 — `electromcp-cli init`)
// ---------------------------------------------------------------------------
//
// Exported as a string constant rather than a JSON file on disk so that `tsc`
// alone produces a fully runnable build/ tree — no separate copy step needed
// during build, no path-resolution drift between dev and published-package.
// `runInit` parses this string with JSON.parse before merging.
// ---------------------------------------------------------------------------

export const MCP_CONFIG_TEMPLATE = `{
  "mcpServers": {
    "electromcp": {
      "command": "npx",
      "args": ["electromcp"]
    }
  }
}
`;

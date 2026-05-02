// ---------------------------------------------------------------------------
// Recipe scope config template (Track 2 — `electromcp-cli init`)
// ---------------------------------------------------------------------------
//
// Full scope catalog; `runInit` filters it down to whatever recipes the user
// requested via `--with-recipes`. Empty `allow.workspaces` means the recipe
// will refuse to act until the operator fills it in — this is the safe default.
// ---------------------------------------------------------------------------

export const SAMPLE_SCOPE_TEMPLATE = `{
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
`;

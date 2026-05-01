/**
 * T1.9 — Config presets (STRICT / BALANCED / PERMISSIVE / DEV)
 *
 * Bundles common defaults so users don't have to remember every toggle.
 * `app_launch({ preset })` resolves a preset to a base settings object;
 * any explicit args passed to `app_launch` win over preset defaults.
 *
 * NOTE: stubMode is plumbed through but not yet wired end-to-end. The
 * actual stubMode runtime behaviour ships in W4 / W5 T3.5; this task
 * only persists the preference on the connection so later waves can
 * read it.
 */
export type PresetName = 'strict' | 'balanced' | 'permissive' | 'dev';

/** Resolved settings shape after a preset is applied. */
export interface PresetSettings {
  /**
   * 'auto' = stub native shell APIs in test contexts (W5 T3.5).
   * 'off'  = let real dialogs/menus/notifications through.
   * 'on'   = always stub.
   */
  stubMode: 'auto' | 'off' | 'on';

  /** When true, every tool call is appended to ~/.electromcp/audit.log. */
  auditLog: boolean;

  /**
   * When true, app_evaluate_main is allowed (overrides ALLOW_MAIN_EVAL env
   * gate for this connection). When false, the existing env-var gate still
   * controls whether main eval is permitted.
   */
  allowMainEval: boolean;

  /** Verbose logging — extra lifecycle / connection traces to stderr. */
  verbose: boolean;

  /** Vision selector fallback opt-in. Default off; only 'permissive'/'dev' enable. */
  visionFallback: boolean;
}

/**
 * Preset → resolved settings table.
 *
 * | preset      | stubMode | auditLog | allowMainEval | verbose | visionFallback |
 * |-------------|----------|----------|---------------|---------|----------------|
 * | strict      | off      | true     | false         | false   | false          |
 * | balanced    | auto     | true     | false         | false   | false          |
 * | permissive  | auto     | false    | true          | false   | true           |
 * | dev         | auto     | false    | true          | true    | true           |
 */
export const PRESETS: Readonly<Record<PresetName, Readonly<PresetSettings>>> = Object.freeze({
  strict: Object.freeze({
    stubMode: 'off',
    auditLog: true,
    allowMainEval: false,
    verbose: false,
    visionFallback: false,
  }),
  balanced: Object.freeze({
    stubMode: 'auto',
    auditLog: true,
    allowMainEval: false,
    verbose: false,
    visionFallback: false,
  }),
  permissive: Object.freeze({
    stubMode: 'auto',
    auditLog: false,
    allowMainEval: true,
    verbose: false,
    visionFallback: true,
  }),
  dev: Object.freeze({
    stubMode: 'auto',
    auditLog: false,
    allowMainEval: true,
    verbose: true,
    visionFallback: true,
  }),
});

/** Default when no preset is provided. Matches `balanced` (sensible test defaults). */
export const DEFAULT_PRESET: PresetName = 'balanced';

/**
 * Resolve the final settings: start from the preset's defaults, then
 * apply explicit overrides (explicit wins). `preset` undefined → DEFAULT_PRESET.
 */
export function resolvePresetSettings(
  preset: PresetName | undefined,
  overrides: Partial<PresetSettings> = {},
): PresetSettings {
  const base = PRESETS[preset ?? DEFAULT_PRESET];
  return {
    stubMode: overrides.stubMode ?? base.stubMode,
    auditLog: overrides.auditLog ?? base.auditLog,
    allowMainEval: overrides.allowMainEval ?? base.allowMainEval,
    verbose: overrides.verbose ?? base.verbose,
    visionFallback: overrides.visionFallback ?? base.visionFallback,
  };
}

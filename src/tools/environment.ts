/**
 * T1.7 — Geolocation / locale / timezone / color-scheme overrides.
 *
 * Surfaces four runtime tools mirroring Playwright launch options:
 *   - app_set_geolocation  → Playwright BrowserContext.setGeolocation + grantPermissions
 *   - app_set_locale       → CDP Emulation.setLocaleOverride
 *   - app_set_timezone     → CDP Emulation.setTimezoneOverride
 *   - app_set_color_scheme → Playwright BrowserContext.emulateMedia
 *
 * Implementation note:
 *   CDP Emulation overrides (locale, timezone) persist only for the lifetime of
 *   the CDP session. Detaching the session reverts the override. So we cache a
 *   single CDP session per (page, context) pair — same shape T1.6 (network)
 *   uses in src/tools/network.ts. If a future task wants a shared helper, factor
 *   `getCdpSession` up to `src/cdp.ts`.
 */
import { z } from 'zod';
import type { BrowserContext, CDPSession, Page } from 'playwright';
import { getConnectionLive } from '../connection.js';
import { jsonResult, errorResult } from './_format.js';
import { ClassifiedError } from '../errors.js';
import type { Telemetry } from '../telemetry.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

type CachedSession = { page: Page; context: BrowserContext; session: CDPSession };
let _cached: CachedSession | null = null;

async function getEnvCdpSession(): Promise<CDPSession> {
  const conn = await getConnectionLive();
  const page = conn.page;
  const context = page.context();

  if (_cached && _cached.page === page && _cached.context === context) {
    return _cached.session;
  }

  if (_cached) {
    try { await _cached.session.detach(); } catch { /* ignore */ }
    _cached = null;
  }

  const session = await context.newCDPSession(page);
  _cached = { page, context, session };
  return session;
}

/** Test/teardown helper — drop the cached CDP session if present. */
export async function _resetEnvCdpSession(): Promise<void> {
  if (!_cached) return;
  try { await _cached.session.detach(); } catch { /* ignore */ }
  _cached = null;
}

async function getContext(): Promise<BrowserContext> {
  const conn = await getConnectionLive();
  const ctx = conn.page.context();
  if (!ctx) {
    throw new ClassifiedError('connection', 'No browser context available for environment override');
  }
  return ctx;
}

export function registerEnvironmentTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'app_set_geolocation',
    'Override the browser context geolocation. Latitude in [-90, 90], longitude in [-180, 180]. Automatically grants the geolocation permission so navigator.geolocation.getCurrentPosition succeeds.',
    {
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
      accuracy: z.number().min(0).optional(),
    },
    async (args) => {
      const { latitude, longitude, accuracy } = args as {
        latitude: number;
        longitude: number;
        accuracy?: number;
      };
      try {
        const context = await getContext();
        await context.setGeolocation({ latitude, longitude, accuracy });
        await context.grantPermissions(['geolocation']);
        return jsonResult({ set: 'geolocation', latitude, longitude, accuracy: accuracy ?? null });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_set_locale',
    'Override the renderer locale (Intl.* APIs, navigator.language). Use BCP 47 tags such as "en-US", "fr-FR", "ja-JP". Implemented via CDP Emulation.setLocaleOverride — main-process process.env.LANG is NOT modified (locale is renderer-side only).',
    {
      locale: z.string().min(2),
    },
    async (args) => {
      const { locale } = args as { locale: string };
      try {
        const session = await getEnvCdpSession();
        await session.send('Emulation.setLocaleOverride', { locale });
        return jsonResult({ set: 'locale', locale });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_set_timezone',
    'Override the renderer timezone for Date / Intl.DateTimeFormat. Pass an IANA timezone name such as "America/New_York" or "Asia/Tokyo". Implemented via CDP Emulation.setTimezoneOverride.',
    {
      timezoneId: z.string().min(1),
    },
    async (args) => {
      const { timezoneId } = args as { timezoneId: string };
      try {
        const session = await getEnvCdpSession();
        await session.send('Emulation.setTimezoneOverride', { timezoneId });
        return jsonResult({ set: 'timezone', timezoneId });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'app_set_color_scheme',
    'Override the prefers-color-scheme media feature. Pass "light", "dark", or "no-preference". Useful for testing dark/light mode without OS-level changes. Uses Playwright Page.emulateMedia, applied to every open window.',
    {
      scheme: z.enum(['light', 'dark', 'no-preference']),
    },
    async (args) => {
      const { scheme } = args as { scheme: 'light' | 'dark' | 'no-preference' };
      try {
        const context = await getContext();
        // BrowserContext lacks emulateMedia in this Playwright version; emulate
        // on every page in the context so multi-window apps stay consistent.
        const pages = context.pages();
        for (const p of pages) {
          await p.emulateMedia({ colorScheme: scheme });
        }
        return jsonResult({ set: 'colorScheme', scheme, applied_to_pages: pages.length });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}

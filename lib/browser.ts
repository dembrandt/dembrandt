/**
 * Lazy loader for the playwright-core browser engines.
 *
 * playwright-core (the driver, ~10MB, no browser download) is a regular
 * dependency, so the import resolves on a plain install without pulling the
 * ~150MB browser binaries onto every consumer — library-only importers
 * (drift, types, normalize, dtcg) and Vercel/CI installs stay lean. The actual
 * browser binary is fetched on demand, by `dembrandt install-browser` or by the
 * first extraction that finds it missing, so only callers that really extract
 * pay for it. Never by a bare `npx playwright install`: playwright-core is
 * pinned to an exact version, and npx installs whatever revision the registry
 * serves today, which the pinned driver then cannot find.
 * The import is still routed through here and guarded so a missing engine
 * surfaces a clear instruction; dynamic `import()` defers resolution to use.
 */

import type { Browser, BrowserType } from 'playwright-core';

export class PlaywrightMissingError extends Error {
  /**
   * Names the engine in the recovery command. `install-browser` defaults to
   * chromium, so a bare hint sends a `--browser firefox` user to a command that
   * reinstalls chromium and leaves them on the identical error.
   */
  constructor(engine = 'chromium') {
    super(`browser engine not available, run: dembrandt install-browser ${engine}`);
    this.name = 'PlaywrightMissingError';
  }
}

/**
 * True when Playwright is reporting a missing browser *binary*, not a missing
 * module. The two failures read alike to a user and need opposite fixes: this
 * one is recoverable without them doing anything.
 *
 * Matched on Playwright's own message because it exposes no error code for it.
 */
export function isMissingBrowserBinary(err: unknown): boolean {
  const message = (err as { message?: string } | null)?.message ?? '';
  return /Executable doesn't exist/i.test(message);
}

const CDP_PLACEHOLDER = '<BROWSER_CDP_ENDPOINT>';

export function redactCdpEndpoint(message: string, endpoint: string): string {
  const literal = message.split(endpoint).join(CDP_PLACEHOLDER);
  let hostname: string;
  try {
    hostname = new URL(endpoint).hostname;
  } catch {
    return literal;
  }
  if (!hostname) return literal;
  const host = hostname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return literal.replace(new RegExp(`[a-z][a-z0-9+.-]*://[^\\s/]*?${host}[^\\s'"\\x1b]*`, 'gi'), CDP_PLACEHOLDER);
}

export async function connectCdp(chromium: BrowserType, endpoint: string): Promise<Browser> {
  try {
    return await chromium.connectOverCDP(endpoint);
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    error.message = redactCdpEndpoint(error.message, endpoint);
    if (error.stack) error.stack = redactCdpEndpoint(error.stack, endpoint);
    if ('log' in error) delete error.log;
    throw error;
  }
}

export async function loadBrowserEngines(): Promise<typeof import('playwright-core')> {
  try {
    return await import('playwright-core');
  } catch {
    throw new PlaywrightMissingError();
  }
}

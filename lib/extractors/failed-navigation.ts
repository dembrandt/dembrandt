import type { Page } from 'playwright-core';

const failures = new WeakMap<object, string>();

/** Follows which address the page was opening when it failed, past any redirect. */
export function trackNavigation(page: Page): () => string | null {
  let failed: string | null = null;
  page.on('requestfailed', (request) => {
    try {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) failed = request.url();
    } catch {
      return;
    }
  });
  return () => failed;
}

export function setFailedNavigation(err: unknown, url: string | null): void {
  if (url && err && typeof err === 'object') failures.set(err, url);
}

export function failedNavigation(err: unknown): string | null {
  return (err && typeof err === 'object' && failures.get(err)) || null;
}

import type { Page, Request } from 'playwright';

function replacesPage(request: Request): boolean {
  if (!request.isNavigationRequest()) return false;
  try { return !request.frame().parentFrame(); } catch { return true; } // a popup has no frame yet
}

/** From here on a click cannot load another page, so nothing from another address is measured as this one. */
export async function stayOnPage(page: Page): Promise<void> {
  await page.context().route('**/*', (route) =>
    (replacesPage(route.request()) ? route.abort('aborted') : route.fallback()).catch(() => {}));
}

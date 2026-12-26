import type { Page, Request } from 'playwright';

const MARK = '__dembrandtSamePage';

function replacesPage(request: Request): boolean {
  if (!request.isNavigationRequest()) return false;
  try { return !request.frame().parentFrame(); } catch { return true; } // a popup has no frame yet
}

/** Chromium: a context route would turn the HTTP cache off and miss what a service worker answers. */
async function blockOverCdp(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const { frameTree } = await cdp.send('Page.getFrameTree');
  cdp.on('Fetch.requestPaused', ({ requestId, frameId }) => {
    (frameId === frameTree.frame.id
      ? cdp.send('Fetch.failRequest', { requestId, errorReason: 'Aborted' })
      : cdp.send('Fetch.continueRequest', { requestId })).catch(() => {});
  });
  await cdp.send('Network.enable');
  await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  await cdp.send('Fetch.enable', { patterns: [{ resourceType: 'Document' }] });
}

/**
 * From here on a click cannot load another page or open one, so nothing from another
 * address is measured as this one. Returns a check for the ways out this cannot close.
 */
export async function stayOnPage(page: Page): Promise<() => Promise<boolean>> {
  page.context().on('page', (popup) => { popup.close().catch(() => {}); });
  await page.evaluate((mark) => {
    window.open = () => null;
    Object.defineProperty(window, mark, { value: true });
  }, MARK);
  await blockOverCdp(page).catch(() => page.context().route('**/*', (route) =>
    (replacesPage(route.request()) ? route.abort('aborted') : route.fallback()).catch(() => {})));
  return () => page.evaluate((mark) => mark in window, MARK).catch(() => false);
}

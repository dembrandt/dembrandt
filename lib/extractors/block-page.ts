import type { Page } from 'playwright-core';

const REFUSALS = [401, 403, 429, 503];
const BLOCK_TITLES = [
  /^access denied( \| .+ used cloudflare to restrict access)?$/i, /^access to this page has been denied\.?$/i, /^just a moment/i, /^attention required! \| cloudflare$/i,
  /^error: the request could not be satisfied$/i, /^vercel security checkpoint$/i, /^pardon our interruption/i,
  /^(401|403|429|503) (unauthorized|forbidden|too many requests|service (temporarily )?unavailable)$/i,
];
const MAX_ELEMENTS = 150;

export class PageBlockedError extends Error {
  readonly code = 'PAGE_BLOCKED';
  constructor(status: number) {
    super(`The site refused this browser (HTTP ${status}) and answered with a block page, so there is no design to read.`);
  }
}

type Seen = { title: string; empty: boolean; elements: number };

/** A refused status alone is not enough: some sites send their real page with one. */
export function isBlockPage(status: number | null, page: Seen): boolean {
  if (status === null || !REFUSALS.includes(status)) return false;
  return page.empty || (page.elements <= MAX_ELEMENTS && BLOCK_TITLES.some((t) => t.test(page.title.trim())));
}

export async function throwIfBlocked(page: Page, status: number | null): Promise<void> {
  const seen = await page.evaluate((): Seen => {
    const all = [...document.querySelectorAll('body *')];
    const shows = (el: Element) => !!el.shadowRoot ||
      (el.matches('img, svg, canvas, video, input, button, select, textarea') && el.getBoundingClientRect().width > 0);
    return { title: document.title, empty: !document.body?.innerText.trim() && !all.some(shows), elements: all.length };
  }).catch(() => null);
  if (seen && isBlockPage(status, seen)) throw new PageBlockedError(status!);
}

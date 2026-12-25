import type { Page } from 'playwright-core';

const REFUSALS = [401, 403, 405, 429, 503, 567];
const BLOCK_TITLES = [
  /^access denied( \| .+ used cloudflare to restrict access)?$/i, /^access to this page has been denied\.?$/i, /^just a moment/i, /^attention required! \| cloudflare$/i,
  /^error: the request could not be satisfied$/i, /^vercel security checkpoint$/i, /^pardon our interruption/i,
  /^sucuri website firewall/i, /^human verification$/i, /^请求已被拦截$/,
  /^(401|403|429|503) (unauthorized|forbidden|too many requests|service (temporarily )?unavailable)$/i,
];
// The scripts a challenge page loads, the same in every language. Cloudflare's /scripts/ path and AWS's token host also serve real pages.
const CHALLENGE_SCRIPTS = 'script[src*="/cdn-cgi/challenge-platform/h/"], script[src*=".captcha-delivery.com/"], script[src*=".captcha.awswaf.com/"]';
const MAX_ELEMENTS = 150;

export class PageBlockedError extends Error {
  readonly code = 'PAGE_BLOCKED';
  constructor(status: number) {
    super(`The site refused this browser (HTTP ${status}) and answered with a block page, so there is no design to read.`);
  }
}

type Seen = { title: string; empty: boolean; elements: number; challenge: boolean };

/** A refused status alone is not enough: some sites send their real page with one. */
export function isBlockPage(status: number | null, page: Seen): boolean {
  if (status === null || !REFUSALS.includes(status)) return false;
  return page.empty || (page.elements <= MAX_ELEMENTS && (page.challenge || BLOCK_TITLES.some((t) => t.test(page.title.trim()))));
}

export async function throwIfBlocked(page: Page, status: number | null): Promise<void> {
  const seen = await page.evaluate((challengeScripts): Seen => {
    const all = [...document.querySelectorAll('body *')];
    const shows = (el: Element) => !!el.shadowRoot || (el.getBoundingClientRect().width > 0 &&
      (el.matches('img, svg, canvas, video, input, button, select, textarea') || getComputedStyle(el).backgroundImage !== 'none'));
    return {
      title: document.title, empty: !document.body?.innerText.trim() && !all.some(shows), elements: all.length,
      challenge: !!document.querySelector(challengeScripts),
    };
  }, CHALLENGE_SCRIPTS).catch(() => null);
  if (seen && isBlockPage(status, seen)) throw new PageBlockedError(status!);
}

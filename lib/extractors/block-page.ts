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

const MISSING = String.raw`((sorry, )?(this |the )?page (could |can ?|was |is |does )?not( be)? (found|exist)|(sorry, )?(this |the )?page (couldn|can|doesn)[’']t (be found|exist)|not found)`;
const ERROR_TITLE = new RegExp(String.raw`^(oops[!.,]?\s*)?(${MISSING}|(error\s*)?404(\s*error)?([\s:,.–-]+${MISSING})?)( \(404\))?[.!]?$`, 'i');

/** An error page that says so: by its status, or by its title or main heading when the site answers 200. */
export function isErrorPage(status: number | null, title: string, heading: string): boolean {
  // The heading is what the page is about. A title can end in the name of a site or a chapter.
  return (status !== null && status >= 400) || (heading.trim() ? [heading] : title.split(/\s[|·•—–-]\s/)).some((text) => ERROR_TITLE.test(text.trim().replace(/\s+/g, ' ')));
}

type Seen = { title: string; empty: boolean; elements: number; challenge: boolean };

/** A refused status alone is not enough: some sites send their real page with one. */
export function isBlockPage(status: number | null, page: Seen): boolean {
  if (status === null || !REFUSALS.includes(status)) return false;
  return page.empty || (page.elements <= MAX_ELEMENTS && (page.challenge || BLOCK_TITLES.some((t) => t.test(page.title.trim()))));
}

/** Throws on a block page. Answers whether the page is an error page, which is measured all the same. */
export async function throwIfBlocked(page: Page, status: number | null): Promise<boolean> {
  const seen = await page.evaluate((challengeScripts): Seen & { heading: string } => {
    const all = [...document.querySelectorAll('body *')];
    const shows = (el: Element) => !!el.shadowRoot || (el.getBoundingClientRect().width > 0 &&
      (el.matches('img, svg, canvas, video, input, button, select, textarea') || getComputedStyle(el).backgroundImage !== 'none'));
    return {
      title: document.title.slice(0, 200), empty: !document.body?.innerText.trim() && !all.some(shows), elements: all.length,
      heading: [...document.querySelectorAll('h1')].find((h) => h.checkVisibility())?.innerText.slice(0, 200) ?? '',
      challenge: !!document.querySelector(challengeScripts),
    };
  }, CHALLENGE_SCRIPTS).catch(() => null);
  if (seen && isBlockPage(status, seen)) throw new PageBlockedError(status!);
  return isErrorPage(status, seen?.title ?? '', seen?.heading ?? '');
}

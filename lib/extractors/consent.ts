import type { Frame, Page } from 'playwright';
import { within } from './within.js';

/**
 * Cookie/consent dismissal.
 *
 * The banner is not always in the main document. Two common cases were
 * previously unreachable:
 *
 *  - iframe-hosted CMPs (Sourcepoint `sp_message_iframe_*`, TrustArc,
 *    Quantcast, Cookiebot's dialog) live in a child frame, so a
 *    `page.evaluate` on the top document never sees the button.
 *  - shadow-DOM CMPs (Usercentrics, Osano, CookieYes) put the button inside
 *    an open shadow root, where `document.querySelector` does not reach.
 *
 * Both leave the overlay up, and the extractors then read the overlay's
 * palette and type as if it were the site's. So: sweep every frame, and
 * pierce open shadow roots in each.
 */

const ACCEPT_SELECTORS = [
  // Generic accept patterns
  'button[id*="accept"]', 'button[class*="accept"]',
  'button[id*="agree"]', 'button[class*="agree"]',
  'button[id*="consent"]', 'button[class*="consent"]',
  '[data-testid*="accept"]', '[data-testid*="agree"]',
  // Common consent libraries
  '#onetrust-accept-btn-handler',
  '.cc-btn.cc-allow', '.cc-accept',
  '[aria-label*="Accept"]', '[aria-label*="agree"]',
  // EU/GDPR common patterns
  'button[data-cookiebanner]',
  '.cookiebanner button', '#cookiebanner button',
  '[class*="cookie"] button[class*="primary"]',
  '[id*="cookie"] button[class*="primary"]',
  '[class*="gdpr"] button', '[id*="gdpr"] button',
  // CMP patterns — main document
  '.sp-message-open .message-button',
  '#sp-cc-accept', '.optanon-allow-all',
  // CMP patterns — inside the CMP's own iframe, where the wrapper class above
  // does not exist and the button stands alone
  '.message-button', '.sp_choice_type_11',
  '#truste-consent-button', '.trustarc-agree-btn',
  '.qc-cmp2-summary-buttons button[mode="primary"]',
  '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
  '#CybotCookiebotDialogBodyButtonAccept',
  // Shadow-DOM CMPs — these ids/classes only resolve once the shadow root is
  // pierced, which the deep query below does
  '#uc-btn-accept-banner', '[data-testid="uc-accept-all-button"]',
  '.osano-cm-accept-all', '.cky-btn-accept',
];

// Last resort inside a frame that looks like a consent surface: match the
// button by its label. Scoped to affirmative-only text so we never click
// "Reject all" or "Manage preferences" (which opens a second overlay).
const ACCEPT_TEXT = /^(accept|allow|agree|i agree|got it|ok|okay|understood|continue)\b/i;
const REJECT_TEXT = /\b(reject|decline|deny|manage|settings|preferences|customi[sz]e|options|necessary only|more info)\b/i;

// Whole labels only: 同意 also starts buttons that sign in or register.
const ACCEPT_LABEL_ZH = /^(我?(同意|接受|允许|允許)(全部|所有|并继续|並繼續|并关闭|並關閉)?|(全部|一律)(同意|接受|允许|允許)|我?知道了|(接受|同意|允许|允許)(全部|所有)?\s?cookies?)$/i;

/**
 * Runs inside the page/frame — Playwright serializes this function, so it must
 * stay self-contained and reference nothing from module scope. Returns the
 * selector that was clicked, or null.
 */
function dismissInFrame(
  { selectors, acceptSrc, rejectSrc, acceptZhSrc }: { selectors: string[]; acceptSrc: string; rejectSrc: string; acceptZhSrc: string }
): string | null {
  const MAX_NODES = 4000;   // bound the shadow walk on pathological DOMs
  const MAX_DEPTH = 6;      // shadow roots nest, but not deeply in practice
  const TEXT_CAP = 60;

  const isVisible = (el: Element): boolean => {
    try {
      const h = el as HTMLElement;
      return h.offsetParent !== null ||
        (typeof h.getClientRects === 'function' && h.getClientRects().length > 0);
    } catch { return false; }
  };
  const leavesPage = (el: Element): boolean => {
    try {
      const link = el.closest('a[href]');
      const href = link?.getAttribute('href') ?? '';
      if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return false;
      const target = new URL(href, location.href);
      return target.origin !== location.origin;
    } catch { return false; }
  };
  let refusedForm = false;
  // The banner stays open when its form is refused, so removeConsent takes it out by this mark.
  const markBanner = (el: Element): void => {
    let banner = el.parentElement;
    while (banner && !banner.matches('dialog, [role="dialog"], [role="alertdialog"]') && !/fixed|sticky/.test(getComputedStyle(banner).position)) banner = banner.parentElement;
    const text = banner?.textContent ?? '';
    const holdsPage = 'header, nav, main, h1, [role="main"], [role="banner"], [role="navigation"], textarea, input:not([type="hidden"], [type="submit"], [type="button"], [type="checkbox"], [type="radio"])';
    if (!banner || banner === document.body || banner.matches(holdsPage) || banner.querySelector(holdsPage)) return;
    if (/cookie|consent|gdpr/i.test(text) && text.length < 1500) banner.setAttribute('data-dembrandt-consent', '');
  };
  const safeClick = (el: Element): boolean => {
    try {
      if (leavesPage(el)) return false;
      if (typeof (el as HTMLElement).click === 'function') {
        const refused = Symbol.for('dembrandt.refusedSubmits');
        const page = window as unknown as Record<symbol, number>;
        const before = page[refused];
        (el as HTMLElement).click();
        refusedForm = page[refused] !== before;
        if (refusedForm) markBanner(el);
        return !refusedForm;
      }
    } catch {}
    return false;
  };

  // Every root worth searching: the document plus each open shadow root.
  const roots: (Document | ShadowRoot)[] = [document];
  let budget = MAX_NODES;
  const collect = (root: Document | ShadowRoot, depth: number): void => {
    if (depth > MAX_DEPTH || budget <= 0) return;
    let all: Element[] = [];
    try { all = Array.from(root.querySelectorAll('*')); } catch { return; }
    for (const el of all) {
      if (budget-- <= 0) return;
      const sr = (el as HTMLElement).shadowRoot;   // null for closed roots
      if (sr) { roots.push(sr); collect(sr, depth + 1); }
    }
  };
  try { collect(document, 0); } catch {}

  for (const sel of selectors) {
    for (const root of roots) {
      try {
        const el = root.querySelector(sel);
        if (el && isVisible(el) && safeClick(el)) return sel;
        if (refusedForm) return null;
      } catch {}
    }
  }

  const textOf = (el: Element): string =>
    String(el.textContent || (el as HTMLInputElement).value || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, TEXT_CAP);
  const submitsForm = (el: Element): boolean =>
    !!(el as HTMLButtonElement).form && (el as HTMLButtonElement).type === 'submit';
  // The nearest box with text of its own is the notice. One that also asks for anything else is left alone, and so is
  // Japanese, which shares the label 同意. A cookie policy named among other documents is not a cookie notice.
  const inCookieNotice = (el: Element): boolean => {
    for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
      const full = (box as HTMLElement).innerText || '';
      let own = full;
      for (const b of box.querySelectorAll('button, [role="button"], input, a, label')) own = own.replace((b as HTMLElement).innerText || '', '');
      const asks = /[\u3040-\u30ff]|协议|協議|条款|條款|规则|規則|注册|註冊|登录|登錄|登入|登陆|登陸|会员|會員|购买|購買|支付|付款|续费|續費|开通|開通|订阅|訂閱|年满|年滿|周岁|歲|岁|通知|推送|下载|下載|安装|安裝/.test(full) ||
        [...box.querySelectorAll('input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="hidden"]), textarea')].some(isVisible);
      if (asks) return false;
      if (/\p{L}/u.test(own)) return full.length <= 1500 && /cookie/i.test(full.replace(/《[^》]*》|cookies?\s*(政策|声明|聲明)/gi, ''));
    }
    return false;
  };

  // Text fallback. Only inside a frame/root that actually looks like consent
  // UI, so an ordinary "Continue" button on the site is never clicked.
  let looksLikeConsent = false;
  try {
    const hay = (document.body?.innerText || '').slice(0, 4000);
    looksLikeConsent = /cookie|consent|gdpr|privacy|tracking/i.test(hay);
  } catch {}

  const acceptZh = new RegExp(acceptZhSrc, 'i');
  const accept = new RegExp(acceptSrc, 'i');
  const reject = new RegExp(rejectSrc, 'i');
  for (const root of roots) {
    let candidates: Element[] = [];
    try {
      candidates = Array.from(
        root.querySelectorAll('button, a[role="button"], [role="button"], input[type="submit"], input[type="button"]')
      ).slice(0, 80);
    } catch { continue; }
    for (const el of candidates) {
      try {
        if (!isVisible(el)) continue;
        const text = textOf(el);
        const accepts = (looksLikeConsent && accept.test(text) && !reject.test(text)) || (acceptZh.test(text) && !submitsForm(el) && inCookieNotice(el));
        if (!accepts) continue;
        if (safeClick(el)) return `text:${text}`;
        if (refusedForm) return null;
      } catch {}
    }
  }
  return null;
}

// Only containers a consent tool injects by itself. A name match on "cookie" would also hit <html> and <body> state classes.
const CONSENT_CONTAINERS = [
  '#onetrust-consent-sdk', '#CybotCookiebotDialog', '#CybotCookiebotDialogBodyUnderlay', '#cmplz-cookiebanner-container',
  '#cmplz-manage-consent', '.cky-consent-container', '.cky-overlay', '.osano-cm-window', '#usercentrics-root', '#truste-consent-track',
  '#qc-cmp2-container', '[id^="sp_message_container_"]', '#shopify-pc__banner', '#didomi-host', '[data-dembrandt-consent]',
].join(',');

/** A dismissed banner stays in the DOM, hidden, and its buttons would still be read as the site's own. */
export async function removeConsent(page: Page): Promise<void> {
  await page.evaluate((containers) => {
    for (const el of document.querySelectorAll(containers)) el.remove();
  }, CONSENT_CONTAINERS).catch(() => {});
}

const FRAME_TIMEOUT_MS = 2500;
const MAX_FRAMES = 12;

/**
 * Try the main document first, then every child frame. Returns a label for the
 * dismissal that succeeded, or null if no banner was found. Never throws: a
 * click can navigate the page and destroy the execution context, which is a
 * successful dismissal, not a failure.
 */
export async function dismissConsent(page: Page): Promise<string | null> {
  let frames: Frame[] = [];
  try { frames = page.frames(); } catch { frames = []; }

  // frames[0] is the main frame, so the main document is tried first and a
  // top-level banner still wins before any iframe is touched.
  for (const frame of frames.slice(0, MAX_FRAMES)) {
    let hit: string | null = null;
    try {
      hit = await within(FRAME_TIMEOUT_MS, frame.evaluate(dismissInFrame, {
        selectors: ACCEPT_SELECTORS,
        acceptSrc: ACCEPT_TEXT.source,
        rejectSrc: REJECT_TEXT.source,
        acceptZhSrc: ACCEPT_LABEL_ZH.source,
      }));
    } catch {
      // Detached frame, cross-origin eval refusal, or a click that navigated
      // the page and destroyed the execution context. Only the last is a
      // dismissal, and it is indistinguishable here — so keep sweeping the
      // remaining frames rather than claiming either outcome.
      continue;
    }
    if (hit) return frame === frames[0] ? hit : `frame:${hit}`;
  }
  return null;
}

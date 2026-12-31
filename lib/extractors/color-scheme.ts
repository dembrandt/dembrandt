import type { Page } from 'playwright';
import type { Canvas } from '../formatters/shadcn.js';

function surface() {
  return getComputedStyle(document.body || document.documentElement).backgroundColor + '|' +
    getComputedStyle(document.documentElement).backgroundColor;
}

/** The fill and text colour of the element that covers most of the page, and the colour most of the text on it has. A site can paint its theme there and leave body as it is. */
export function readCanvas(page: Page): Promise<Canvas> {
  return page.evaluate(() => {
    const opaque = (color: string) => Number(/^(rgb|hsl)a\(|\//.test(color) ? color.match(/([\d.]+)\)$/)?.[1] ?? 1 : 1) >= 0.9;
    const least = Math.max(innerHeight * 0.9, document.documentElement.scrollHeight * 0.6);
    let best: { area: number; background: string; el: Element } | null = null;
    for (const el of document.body.querySelectorAll('*')) {
      const { width, height } = el.getBoundingClientRect();
      if (width < innerWidth * 0.9 || height < least || width * height < (best?.area ?? 0)) continue;
      const { backgroundColor, position } = getComputedStyle(el);
      if (position !== 'fixed' && opaque(backgroundColor)) best = { area: width * height, background: backgroundColor, el };
    }
    if (!best) return null;
    const { color: text } = getComputedStyle(best.el);
    const letters = new Map<string, number>([[text, 0]]);
    for (const el of best.el.querySelectorAll('*')) {
      const length = [...el.childNodes].reduce((sum, node) => sum + (node.nodeType === 3 ? node.textContent!.trim().length : 0), 0);
      if (!length || el.matches('script, style, noscript') || !el.checkVisibility()) continue;
      const { color } = getComputedStyle(el);
      letters.set(color, (letters.get(color) ?? 0) + length);
    }
    const ownText = text !== getComputedStyle(best.el.parentElement!).color;
    return { background: best.background, text, ownText, words: [...letters].reduce((most, each) => (each[1] > most[1] ? each : most))[0] };
  });
}

export async function switchToDark(page: Page, capMs: number, settleMs: number) {
  const before = await page.evaluate(surface);
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-theme', 'dark');
    document.documentElement.setAttribute('data-mode', 'dark');
    document.body.setAttribute('data-theme', 'dark');
    document.documentElement.classList.add('dark', 'dark-mode', 'theme-dark');
    document.body.classList.add('dark', 'dark-mode', 'theme-dark');
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction((b) => {
    const now = getComputedStyle(document.body || document.documentElement).backgroundColor + '|' +
      getComputedStyle(document.documentElement).backgroundColor;
    return now !== b;
  }, before, { timeout: capMs }).catch(() => {});
  await page.waitForTimeout(settleMs);
}

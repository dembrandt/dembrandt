import type { Page } from 'playwright';

function surface() {
  return getComputedStyle(document.body || document.documentElement).backgroundColor + '|' +
    getComputedStyle(document.documentElement).backgroundColor;
}

/** The fill and text colour of the element that covers most of the page. A site can paint its theme there and leave body as it is. */
export function readCanvas(page: Page): Promise<{ background: string; text: string } | null> {
  return page.evaluate(() => {
    const opaque = (color: string) => Number(/^(rgb|hsl)a\(|\//.test(color) ? color.match(/([\d.]+)\)$/)?.[1] ?? 1 : 1) >= 0.9;
    const least = Math.max(innerHeight * 0.9, document.documentElement.scrollHeight * 0.6);
    let best: { area: number; background: string; text: string } | null = null;
    for (const el of document.body.querySelectorAll('*')) {
      const { width, height } = el.getBoundingClientRect();
      if (width < innerWidth * 0.9 || height < least || width * height < (best?.area ?? 0)) continue;
      const { backgroundColor, color, position } = getComputedStyle(el);
      if (position !== 'fixed' && opaque(backgroundColor)) best = { area: width * height, background: backgroundColor, text: color };
    }
    return best && { background: best.background, text: best.text };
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

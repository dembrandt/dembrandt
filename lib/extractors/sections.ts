import type { Page } from 'playwright-core';
import { checked, SHARED } from './surfaces.js';
import type { SectionStyle } from '../types.js';

/** The bands a page is made of, from the top down, with their fill, the space around their content and their heading. */
export async function extractSections(page: Page): Promise<SectionStyle[]> {
  return checked(await page.evaluate((shared) => {
    const { clear, shown, textLook, words, behind, image, deepest } = new Function(`${shared}; return { clear, shown, textLook, words, behind, image, deepest };`)();
    // Content that fades in on scroll already has its place.
    const laid = (el: Element) => el.checkVisibility({ visibilityProperty: true });
    const HEADINGS = 'h1, h2, h3, h4, h5, h6';
    const outside = 'header, nav, footer, aside, dialog, [role="banner"], [role="navigation"], [role="contentinfo"], [role="dialog"], [role="complementary"]';
    const box = (el: Element) => el.getBoundingClientRect();
    const flat = (el: Element): Element[] => [...el.children].flatMap((c) => getComputedStyle(c).display === 'contents' ? flat(c) : c);
    const bands = (el: Element) => flat(el).filter((c) => {
      const b = box(c);
      return b.width >= innerWidth * 0.6 && b.height >= 120 && !/fixed|absolute/.test(getComputedStyle(c).position) && shown(c) && (!c.matches(outside) || c.matches('header') && c.querySelector('h1'));
    });
    // The main heading ranks with the section headings below it.
    const rank = (h: Element) => Math.max(2, Number(h.tagName[1]));
    const headings = (el: Element) => [...el.querySelectorAll(HEADINGS)].filter((h) => laid(h) && words(h));
    const split = (el: Element, depth = 0): Element[] => {
      const parts = depth < 12 ? bands(el) : [];
      if (parts.length === 1 && box(parts[0]).height > box(el).height * 0.7) return split(parts[0], depth + 1);
      const top = Math.min(...headings(el).map(rank));
      const own = parts.filter((part) => headings(part).some((h) => rank(h) === top));
      return own.length > 1 ? parts.flatMap((part) => split(part, depth + 1)) : [el];
    };
    const main = [...document.querySelectorAll('main, [role="main"]')].find((el) => shown(el) && box(el).height > innerHeight / 2);
    const found = split(main ?? document.body);
    if (found.length < 2) return [];

    const first = headings(document.body).find((h) => h.tagName === 'H1');
    return found.slice(0, 24).map((el) => {
      const b = box(el);
      // Positioned words are content, a positioned picture is most often decoration.
      const inFlow = (n: Element) => { for (let up: Element | null = n; up && up !== el; up = up.parentElement) if (/absolute|fixed/.test(getComputedStyle(up).position)) return false; return true; };
      const content = [...el.querySelectorAll('*')].filter((n) => ([...n.childNodes].some((c) => c.nodeType === 3 && c.textContent!.trim()) || n.matches('img, svg, video, picture, canvas, input, button') && inFlow(n)) && !n.closest('style, script, noscript') && !n.parentElement?.closest('svg') && laid(n))
        .map(box).filter((r) => r.width > 2 && r.height > 2 && r.right > 0 && r.left < innerWidth && r.bottom > b.top && r.top < b.bottom);
      const painted = [el, ...el.querySelectorAll('*')].filter((n) => { const r = box(n); return r.width >= b.width * 0.95 && r.height >= b.height * 0.8 && (!clear(getComputedStyle(n).backgroundColor) || image(n)) && shown(n); }).pop();
      const painting = painted ? image(painted) : null;
      const heading = headings(el).sort((x, y) => rank(x) - rank(y))[0];
      const edge = (value: number) => Math.max(0, Math.round(value));
      return {
        text: heading ? words(heading).slice(0, 60) : '',
        hero: !!first && el.contains(first),
        box: { width: Math.round(b.width), height: Math.round(b.height) },
        backgroundColor: !painted ? behind(el) : clear(getComputedStyle(painted).backgroundColor) ? null : getComputedStyle(painted).backgroundColor,
        ...(painting && { backgroundImage: painting }),
        space: content.length ? { top: edge(Math.min(...content.map((r) => r.top)) - b.top), bottom: edge(b.bottom - Math.max(...content.map((r) => r.bottom))) } : null,
        content: content.length ? { width: edge(Math.min(innerWidth, Math.max(...content.map((r) => r.right))) - Math.max(0, Math.min(...content.map((r) => r.left)))) } : null,
        heading: heading ? textLook(deepest(heading)) : null,
      };
    });
  }, SHARED));
}

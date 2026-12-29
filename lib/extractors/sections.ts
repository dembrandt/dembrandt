import type { Page } from 'playwright-core';
import { boxed, checked, SHARED } from './surfaces.js';
import type { SectionStyle } from '../types.js';

/** The bands a page is made of, from the top down, with their fill, the space around their content and their heading. */
export async function extractSections(page: Page): Promise<SectionStyle[]> {
  return boxed(checked(await page.evaluate((shared) => {
    const { clear, shown, textLook, words, behind, image, deepest } = new Function(`${shared}; return { clear, shown, textLook, words, behind, image, deepest };`)();
    // Content that fades in on scroll already has its place.
    const laid = (el: Element) => el.checkVisibility({ visibilityProperty: true });
    const HEADINGS = 'h1, h2, h3, h4, h5, h6';
    const outside = 'header, nav, footer, aside, dialog, [role="banner"], [role="navigation"], [role="contentinfo"], [role="dialog"], [role="complementary"]';
    const box = (el: Element) => el.getBoundingClientRect();
    // A form field named "children" hides the property of its form.
    const childrenOf = Object.getOwnPropertyDescriptor(Element.prototype, 'children')!.get!;
    const flat = (el: Element): Element[] => ([...childrenOf.call(el)] as Element[]).flatMap((c) => getComputedStyle(c).display === 'contents' ? flat(c) : c);
    const bands = (el: Element) => flat(el).filter((c) => {
      const b = box(c);
      return b.width >= innerWidth * 0.6 && b.height >= 120 && !/fixed|absolute/.test(getComputedStyle(c).position) && shown(c) && (!c.matches(outside) || c.matches('header') && c.querySelector('h1'));
    });
    // The main heading ranks with the section headings below it.
    const rank = (h: Element) => Math.max(2, Number(h.tagName[1]));
    const main = [...document.querySelectorAll('main, [role="main"]')].find((el) => shown(el) && box(el).height > innerHeight / 2);
    // A page behind a notice can be locked in place, so what holds the content does not count.
    const floats = (el: Element) => { for (let up: Element | null = el; up && up !== main && up !== document.body; up = up.parentElement) if (getComputedStyle(up).position === 'fixed') return true; return false; };
    // Notices, menus and the page header and footer have headings of their own.
    const ranked = [...document.querySelectorAll(HEADINGS)].filter((h) => laid(h) && words(h) && !floats(h)
      && !h.closest('nav, footer, aside, dialog, [role="navigation"], [role="contentinfo"], [role="dialog"], [role="alertdialog"], [role="complementary"]')
      && (h.tagName === 'H1' || !h.closest('header, [role="banner"]') || !!h.closest('main, section, article')));
    const headings = (el: Element) => ranked.filter((h) => el.contains(h));
    const split = (el: Element, depth = 0): Element[] => {
      const parts = depth < 12 ? bands(el) : [];
      const top = headings(el).reduce((low, h) => Math.min(low, rank(h)), 9);
      const best = headings(el).filter((h) => rank(h) === top);
      const own = parts.filter((part) => best.some((h) => part.contains(h)));
      if (own.length > 1) return parts.flatMap((part) => split(part, depth + 1));
      const only = own[0] ?? (parts.length === 1 ? parts[0] : null);
      const inner = only ? split(only, depth + 1) : [];
      // A heading beside the parts belongs to them when they are of a lower rank, and stands apart when they are its equals.
      return inner.filter((part) => headings(part).some((h) => rank(h) <= top)).length > 1 ? inner : [el];
    };
    // Some pages put only their hero in main and the rest of the bands after it.
    const beside = main && ranked.some((h) => !main.contains(h) && rank(h) === 2);
    const found = split(beside ? document.body : main ?? document.body);
    if (found.length < 2) return [];

    const first = found.flatMap(headings).find((h) => h.tagName === 'H1');
    const alpha = (c: string) => Number(/^(rgb|hsl)a\(|\//.test(c) ? c.match(/([\d.]+)\)$/)?.[1] ?? 1 : 1);
    const solid = (n: Element) => { let o = 1; for (let up: Element | null = n; up; up = up.parentElement) o *= Number(getComputedStyle(up).opacity); return o; };
    // A picture in the flow is a backdrop when a heading lies on it.
    const under = (n: Element) => { const p = box(n); return ranked.some((h) => { const r = box(h); return r.top >= p.top && r.bottom <= p.bottom && r.left >= p.left && r.right <= p.right; }); };
    type Fill = { backgroundColor: string | null; backgroundImage?: string };
    // Layers from the back to the front. A faint one tints what is behind it and is not the fill, unless nothing else is painted.
    const fillOf = (el: Element, b: DOMRect, inFlow: (n: Element) => boolean) => [el, ...el.querySelectorAll('*')].reduce<Fill | null>((fill, n) => {
      const r = box(n);
      if (r.width < b.width * 0.95 || r.height < b.height * 0.8) return fill;
      if (n.matches('img, video, picture, canvas')) return inFlow(n) && !under(n) || !shown(n) ? fill : { backgroundColor: null, backgroundImage: 'image' };
      const color = getComputedStyle(n).backgroundColor, painting = image(n);
      if (clear(color) && !painting || !shown(n)) return fill;
      if (painting) return fill?.backgroundImage === 'image' ? fill : { backgroundColor: clear(color) ? null : color, backgroundImage: painting };
      return alpha(color) * solid(n) >= (fill?.backgroundImage ? 0.95 : 0.5) || !fill ? { backgroundColor: color } : fill;
    }, null) ?? { backgroundColor: behind(el) };
    return found.slice(0, 24).map((el) => {
      const b = box(el);
      // Positioned words are content, a positioned picture is most often decoration.
      const inFlow = (n: Element) => { for (let up: Element | null = n; up && up !== el; up = up.parentElement) if (/absolute|fixed/.test(getComputedStyle(up).position)) return false; return true; };
      const content = [...el.querySelectorAll('*')].filter((n) => ([...n.childNodes].some((c) => c.nodeType === 3 && c.textContent!.trim()) || n.matches('img, svg, video, picture, canvas, input, button') && inFlow(n)) && !n.closest('style, script, noscript') && !n.parentElement?.closest('svg') && laid(n))
        .map(box).filter((r) => r.width > 2 && r.height > 2 && r.right > 0 && r.left < innerWidth && r.bottom > b.top && r.top < b.bottom);
      const least = (list: number[]) => list.reduce((x, y) => Math.min(x, y), Infinity);
      const heading = headings(el).sort((x, y) => rank(x) - rank(y))[0];
      const edge = (value: number) => Math.max(0, Math.round(value));
      return {
        text: heading ? words(heading).slice(0, 60) : '',
        hero: !!first && el.contains(first),
        box: { width: Math.round(b.width), height: Math.round(b.height) },
        ...fillOf(el, b, inFlow),
        space: content.length ? { top: edge(least(content.map((r) => r.top)) - b.top), bottom: edge(b.bottom + least(content.map((r) => -r.bottom))) } : null,
        content: content.length ? { width: edge(Math.min(innerWidth, -least(content.map((r) => -r.right))) - Math.max(0, least(content.map((r) => r.left)))) } : null,
        heading: heading ? textLook(deepest(heading)) : null,
      };
    });
  }, SHARED)));
}

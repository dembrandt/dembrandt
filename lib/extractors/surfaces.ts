import type { Page } from 'playwright-core';
import { remember } from './components.js';
import type { CardStyle, NavigationStyle } from '../types.js';

const MAX_CARDS = 4;

/** Runs in the page, so it must stay self-contained. */
const SHARED = `
  const clear = (c) => !c || c === 'transparent' || /[,\\/]\\s*0(\\.0+)?\\)$/.test(c) && /^(rgba|[a-z-]+\\(.*\\/)/.test(c);
  const shown = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const textLook = (el) => {
    const s = getComputedStyle(el);
    return { fontFamily: s.fontFamily.split(',')[0].replace(/["']/g, '').trim(), fontSize: s.fontSize, fontWeight: s.fontWeight, color: s.color };
  };
  const words = (el) => (el.innerText || '').trim().replace(/\\s+/g, ' ');
  const line = (s, side) => parseFloat(s['border' + side + 'Width']) > 0 && s['border' + side + 'Style'] !== 'none' && !clear(s['border' + side + 'Color'])
    ? s['border' + side + 'Width'] + ' ' + s['border' + side + 'Style'] + ' ' + s['border' + side + 'Color'] : null;
  const drawnShadow = (s) => s.boxShadow !== 'none' && s.boxShadow.split(/,(?![^(]*\\))/).some((l) => !clear((l.match(/[a-z-]+\\([^)]*\\)/) || [''])[0])) ? s.boxShadow : null;
  const behind = (el) => { for (let n = el; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; if (!clear(c)) return c; } return 'rgb(255, 255, 255)'; };
  const most = (list, key) => { const n = new Map(); for (const x of list) { const k = key(x); n.set(k, [...(n.get(k) || []), x]); } return [...n.values()].sort((a, b) => b.length - a.length)[0] || []; };
`;

/** A card is a drawn box with text that the page repeats side by side or in a list. */
export async function extractCards(page: Page): Promise<CardStyle[]> {
  return remember(await page.evaluateHandle(({ shared, max }) => {
    const { clear, shown, textLook, words, line, drawnShadow, behind, most } =
      new Function(`${shared}; return { clear, shown, textLook, words, line, drawnShadow, behind, most };`)();
    const outside = 'nav, [role="navigation"], [role="banner"], [role="contentinfo"], body > header, body > footer, dialog, [role="dialog"], [role="menu"], button, pre, table, form';

    type Card = { el: HTMLElement; box: DOMRect; fill: string | null; border: string | null; shadow: string | null; radius: string };
    const looks = new Map<string, Card[]>();
    for (const el of Array.from(document.querySelectorAll('li, article, section, div, a, figure')).slice(0, 8000) as HTMLElement[]) {
      const box = el.getBoundingClientRect();
      if (box.width < 160 || box.width > 900 || box.height < 72 || box.height > 1000 || box.width > innerWidth * 0.75) continue;
      if (!el.firstElementChild || el.closest(outside)) continue;
      const s = getComputedStyle(el);
      const fill = !clear(s.backgroundColor) && s.backgroundColor !== (el.parentElement ? behind(el.parentElement) : '') ? s.backgroundColor : null;
      const sides = ['Top', 'Right', 'Bottom', 'Left'].map((side) => line(s, side));
      const border = sides.every((side) => side && side === sides[0]) ? sides[0] : null;
      const shadow = drawnShadow(s);
      if (!fill && !border && !shadow || !shown(el) || words(el).length < 12) continue;
      const key = [fill, border, shadow, s.borderRadius].join('|');
      looks.set(key, [...(looks.get(key) ?? []), { el, box, fill, border, shadow, radius: s.borderRadius }]);
    }

    const repeated = [...looks.values()].map((group) => {
      const row = most(group, (card) => card.el.parentElement);
      const list = row.length > 1 ? row : most(group, (card) => card.el.parentElement?.parentElement);
      return { group, list };
    }).filter(({ list }) => list.length > 1);
    // A box drawn inside every card belongs to the card.
    const outer = repeated.filter(({ group }) => !group.every((card) =>
      repeated.some((other) => other.group !== group && other.group.some((o) => o.el !== card.el && o.el.contains(card.el)))));

    const inset = (el: HTMLElement) => {
      let node: Element = el;
      for (let i = 0; i < 4; i++) {
        const padding = getComputedStyle(node).padding;
        if (/[1-9]/.test(padding)) return padding;
        const next = [...node.children].find((child) => words(child));
        if (!next) break;
        node = next;
      }
      return '0px';
    };

    const found = outer.sort((a, b) => b.group.length - a.group.length).slice(0, max).map(({ group, list }) => {
      const { el, box, fill, border, shadow, radius } = list[0];
      const inside = [...el.querySelectorAll('*')].filter((n) => shown(n) && [...n.childNodes].some((c) => c.nodeType === 3 && (c.textContent ?? '').trim().length > 1)) as HTMLElement[];
      const size = (n: Element) => parseFloat(getComputedStyle(n).fontSize) * 10 + parseFloat(getComputedStyle(n).fontWeight) / 100;
      const heading = el.querySelector('h1, h2, h3, h4, h5, h6');
      const title = heading && shown(heading) ? heading : [...inside].sort((a, b) => size(b) - size(a))[0];
      const text = inside.filter((n) => n !== title && !title?.contains(n)).sort((a, b) => words(b).length - words(a).length)[0];
      const row = list.filter((card) => Math.abs(card.box.top - box.top) < 4).sort((a, b) => a.box.left - b.box.left);
      const below = list.filter((card) => card.box.top > box.bottom - 1).sort((a, b) => a.box.top - b.box.top)[0];
      const gap = row.length > 1 ? row[1].box.left - row[0].box.right : below ? below.box.top - box.bottom : null;
      return {
        els: group.map((card) => card.el),
        data: {
          count: group.length,
          text: title ? words(title).slice(0, 60) : '',
          states: { default: { backgroundColor: fill, border: border ?? 'none', boxShadow: shadow ?? 'none', borderRadius: radius, padding: inset(el), color: getComputedStyle(title ?? el).color } },
          box: { width: Math.round(box.width), height: Math.round(box.height) },
          columns: row.length,
          gap: gap !== null && gap >= 0 ? `${Math.round(gap)}px` : null,
          title: title ? textLook(title) : null,
          body: text ? textLook(text) : null,
          hasImage: !!el.querySelector('img, picture, video'),
          isLink: el.matches('a[href]') || [...el.querySelectorAll('a[href]')].some((a) => { const b = a.getBoundingClientRect(); return b.width * b.height > box.width * box.height * 0.8 || getComputedStyle(a, '::after').position === 'absolute' || getComputedStyle(a, '::before').position === 'absolute'; }),
        },
      };
    });
    return { data: found.map((card) => card.data), els: found.map((card) => card.els) };
  }, { shared: SHARED, max: MAX_CARDS }), (data) => data);
}

/** The bar at the top, the menu at the side and the footer, each with the look of its links. */
export async function extractNavigation(page: Page): Promise<NavigationStyle[]> {
  return remember(await page.evaluateHandle(({ shared }) => {
    const { clear, shown, textLook, words, line, drawnShadow, behind, most } =
      new Function(`${shared}; return { clear, shown, textLook, words, line, drawnShadow, behind, most };`)();
    const linksIn = (el: Element) => [...el.querySelectorAll('a[href], button')].filter((a) => shown(a) && words(a) && words(a).length <= 40) as HTMLElement[];
    const top = (el: Element) => el.getBoundingClientRect().top + scrollY;
    const all = (selector: string) => [...document.querySelectorAll(selector)].filter((el) => shown(el) && !el.closest('dialog, [role="dialog"]')) as HTMLElement[];

    const bars = all('header, nav, [role="banner"], [role="navigation"]').map((el) => {
      let bar = el;
      while (bar.parentElement && bar.parentElement !== document.body && bar.getBoundingClientRect().width < innerWidth * 0.95 && bar.parentElement.getBoundingClientRect().height <= 200) bar = bar.parentElement;
      return bar;
    }).filter((el) => {
      const b = el.getBoundingClientRect();
      return top(el) < 200 && b.width >= innerWidth * 0.6 && b.height >= 32 && b.height <= 200 && linksIn(el).length > 1;
    });
    const header = bars.sort((a, b) => linksIn(b).length - linksIn(a).length || a.getBoundingClientRect().height - b.getBoundingClientRect().height)[0];
    const sidebar = all('aside, nav, [role="navigation"]').filter((el) => {
      const b = el.getBoundingClientRect();
      return !header?.contains(el) && b.width >= 120 && b.width <= 400 && b.height >= 240 && b.left < innerWidth * 0.35 && !el.closest('footer') && linksIn(el).length > 3;
    }).sort((a, b) => linksIn(b).length - linksIn(a).length)[0];
    const footer = all('footer, [role="contentinfo"]').filter((el) => el.getBoundingClientRect().width >= innerWidth * 0.6 && !el.closest('article')).pop();

    const describe = (region: string, el: HTMLElement) => {
      const links = linksIn(el);
      const plain = links.filter((a) => a.matches('a[href]') && clear(getComputedStyle(a).backgroundColor) && a.getAttribute('aria-current') !== 'page');
      const common = most(plain.length ? plain : links, (a) => Object.values(textLook(a)).join('|'));
      const current = el.querySelector('[aria-current="page"], [aria-current="true"]');
      const s = getComputedStyle(el);
      const link = common[0] ?? links[0];
      // A header can hold two bars; the colour is the one behind its links.
      const painted = [el, ...el.querySelectorAll('*')].filter((n) => !clear(getComputedStyle(n).backgroundColor) && n.getBoundingClientRect().width >= el.getBoundingClientRect().width * 0.95 && (!link || n.contains(link))).pop();
      const held = [el, ...(function* () { for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) yield n; })()]
        .find((n) => /sticky|fixed/.test(getComputedStyle(n).position));
      const boxes = links.map((a) => a.getBoundingClientRect());
      const steps = boxes.flatMap((a) => boxes.map((b) => region === 'sidebar'
        ? (Math.abs(a.left - b.left) < 4 ? b.top - a.bottom : -1)
        : (Math.abs(a.top - b.top) < 4 ? b.left - a.right : -1))).filter((step) => step >= 0);
      const mark = current ? getComputedStyle(current) : null;
      return {
        els: common,
        data: {
          region,
          box: { width: Math.round(el.getBoundingClientRect().width), height: Math.round(el.getBoundingClientRect().height) },
          backgroundColor: painted ? getComputedStyle(painted).backgroundColor : behind(el),
          border: region === 'header' ? line(s, 'Bottom') : region === 'footer' ? line(s, 'Top') : line(s, 'Right'),
          boxShadow: drawnShadow(s),
          position: held ? getComputedStyle(held).position : 'static',
          blur: [el, held].some((n) => n && getComputedStyle(n).backdropFilter?.includes('blur')),
          links: links.length,
          gap: steps.length ? `${Math.round(Math.min(...steps))}px` : null,
          states: { default: link ? { ...textLook(link), padding: getComputedStyle(link).padding } : {} },
          current: mark ? { ...textLook(current), backgroundColor: clear(mark.backgroundColor) ? null : mark.backgroundColor, border: line(mark, 'Bottom') ?? line(mark, 'Left') } : null,
        },
      };
    };
    const found = ([['header', header], ['sidebar', sidebar], ['footer', footer]] as [string, HTMLElement | undefined][])
      .filter(([, el]) => el).map(([region, el]) => describe(region, el!)).filter(({ els }) => els.length);
    return { data: found.map((n) => n.data), els: found.map((n) => n.els) };
  }, { shared: SHARED }), (data) => data) as Promise<NavigationStyle[]>;
}

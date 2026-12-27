import type { Page } from 'playwright-core';
import { remember } from './components.js';
import { LABEL } from './label.js';
import { PAINTED } from './painted.js';
import type { CardStyle, NavigationStyle } from '../types.js';

const MAX_CARDS = 6;

const plain = (value: unknown, limit = 2000) => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f-\x9f]/g, '').slice(0, limit) : value === null || typeof value === 'boolean' ? value : Number(value) || 0;
/** A hostile page can answer with text where a number belongs, or with control codes. */
export const checked = <T>(value: T, numbers = false): T => clean(value, numbers) as T;
const clean = (value: unknown, numbers = false): unknown =>
  Array.isArray(value) ? value.map((v) => clean(v))
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, v]) => [key, clean(v, /^(count|columns|links|tabs|width|height|top|bottom)$/.test(key))]))
      : numbers ? Number(value) || 0 : plain(value);

/** A page can also answer with something that is not a list of measured boxes. */
export function boxed<T extends { box: { width: number; height: number }; states?: object }>(entries: T[], states = false): T[] {
  if (!Array.isArray(entries) || !entries.every((e) => typeof e?.box?.width === 'number' && typeof e.box.height === 'number' && (!states || !!(e.states as { default?: object } | undefined)?.default))) throw new TypeError('the page did not answer with measured boxes');
  return entries;
}

/** Runs in the page, so it must stay self-contained. */
export const SHARED = `${PAINTED}${LABEL}
  const clear = (c) => !c || c === 'transparent' || /[,\\/]\\s*0(\\.0+)?\\)$/.test(c) && /^(rgba|[a-z-]+\\(.*\\/)/.test(c);
  const textLook = (el) => {
    const s = getComputedStyle(el);
    return { fontFamily: familyName(s.fontFamily.split(',')[0].replace(/["']/g, '').trim()), fontSize: s.fontSize, fontWeight: s.fontWeight, color: s.color };
  };
  const line = (s, side) => parseFloat(s['border' + side + 'Width']) > 0 && s['border' + side + 'Style'] !== 'none' && !clear(s['border' + side + 'Color'])
    ? s['border' + side + 'Width'] + ' ' + s['border' + side + 'Style'] + ' ' + s['border' + side + 'Color'] : null;
  const drawnShadow = (s) => s.boxShadow !== 'none' && s.boxShadow.split(/,(?![^(]*\\))/).some((l) => !clear((l.match(/[a-z-]+\\([^)]*\\)/) || [''])[0])) ? s.boxShadow : null;
  const behind = (el) => { for (let n = el; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; if (!clear(c)) return c; } return 'rgb(255, 255, 255)'; };
  const image = (el) => paintedImage(el)?.image ?? null;
  const most = (list, key) => { const n = new Map(); for (const x of list) { const k = key(x); n.set(k, [...(n.get(k) || []), x]); } return [...n.values()].sort((a, b) => b.length - a.length)[0] || []; };
`;

/** A card is a drawn box with text that the page repeats side by side or in a list. */
export async function extractCards(page: Page): Promise<CardStyle[]> {
  return remember(await page.evaluateHandle(({ shared, max }) => {
    const { clear, shown, textLook, words, line, drawnShadow, behind, image, deepest, most } =
      new Function(`${shared}; return { clear, shown, textLook, words, line, drawnShadow, behind, image, deepest, most };`)();
    const outside = 'nav, [role="navigation"], [role="banner"], [role="contentinfo"], body > header, body > footer, dialog, [role="dialog"], [role="menu"], button, pre, table, form';

    type Card = { el: HTMLElement; box: DOMRect; fill: string | null; painting: string | null; border: string | null; shadow: string | null; radius: string };
    const looks = new Map<string, Card[]>();
    for (const el of Array.from(document.querySelectorAll('li, article, section, div, a, figure')).slice(0, 8000) as HTMLElement[]) {
      const box = el.getBoundingClientRect();
      if (box.width < 160 || box.width > 900 || box.height < 72 || box.height > 1000 || innerWidth > 700 && box.width > innerWidth * 0.75) continue;
      if (!el.firstElementChild || el.closest(outside)) continue;
      const s = getComputedStyle(el);
      const fill = !clear(s.backgroundColor) && s.backgroundColor !== (el.parentElement ? behind(el.parentElement) : '') ? s.backgroundColor : null;
      const painting = image(el);
      const sides = ['Top', 'Right', 'Bottom', 'Left'].map((side) => line(s, side));
      const border = sides.every((side) => side && side === sides[0]) ? sides[0] : null;
      const shadow = drawnShadow(s);
      if (!fill && !painting && !border && !shadow || !shown(el) || words(el).length < 12) continue;
      const key = [fill, painting, border, shadow, s.borderRadius].join('|');
      looks.set(key, [...(looks.get(key) ?? []), { el, box, fill, painting, border, shadow, radius: s.borderRadius }]);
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
      const { el, box, fill, painting, border, shadow, radius } = list[0];
      const inside = [...el.querySelectorAll('*')].filter((n) => shown(n) && [...n.childNodes].some((c) => c.nodeType === 3 && (c.textContent ?? '').trim().length > 1)) as HTMLElement[];
      const size = (n: Element) => parseFloat(getComputedStyle(n).fontSize) * 10 + parseFloat(getComputedStyle(n).fontWeight) / 100;
      const heading = el.querySelector('h1, h2, h3, h4, h5, h6');
      const title = heading && shown(heading) ? deepest(heading) : [...inside].sort((a, b) => size(b) - size(a))[0];
      const text = inside.filter((n) => n !== title && !title?.contains(n) && !n.contains(title ?? null)).sort((a, b) => words(b).length - words(a).length)[0];
      const row = list.filter((card) => Math.abs(card.box.top - box.top) < 4 && card.box.left >= -4 && card.box.right <= innerWidth + 4).sort((a, b) => a.box.left - b.box.left);
      const below = list.find((card) => card.el === el.nextElementSibling && card.box.top > box.bottom - 1);
      const gap = row.length > 1 ? row[1].box.left - row[0].box.right : below ? below.box.top - box.bottom : null;
      return {
        els: group.map((card) => card.el),
        data: {
          count: group.length,
          text: title ? words(title).slice(0, 60) : '',
          states: { default: { backgroundColor: fill, ...(painting && { backgroundImage: painting }), border: border ?? 'none', boxShadow: shadow ?? 'none', borderRadius: radius, padding: inset(el), color: getComputedStyle(title ?? el).color } },
          box: { width: Math.round(box.width), height: Math.round(box.height) },
          columns: row.length,
          gap: gap !== null && gap >= 0 ? `${Math.round(gap)}px` : null,
          title: title ? textLook(title) : null,
          body: text ? textLook(text) : null,
          hasImage: !!el.querySelector('img, picture, video'),
          isLink: el.matches('a[href]') || [...el.querySelectorAll('a[href]')].some((a) => { const b = a.getBoundingClientRect(); return b.width * b.height > box.width * box.height * 0.8 || ['::after', '::before'].some((part) => { const p = getComputedStyle(a, part); return p.position === 'absolute' && parseFloat(p.width) * parseFloat(p.height) > box.width * box.height * 0.8; }); }),
        },
      };
    });
    return { data: found.map((card) => card.data), els: found.map((card) => card.els) };
  }, { shared: SHARED, max: MAX_CARDS }), (data) => data, checked);
}

/** The bar at the top, the menu at the side and the footer, each with the look of its links. */
export async function extractNavigation(page: Page): Promise<NavigationStyle[]> {
  return remember(await page.evaluateHandle(({ shared }) => {
    const { clear, shown, textLook, words, line, drawnShadow, behind, image, seen, deepest, most } =
      new Function(`${shared}; return { clear, shown, textLook, words, line, drawnShadow, behind, image, seen, deepest, most };`)();
    const inSight = (el: Element) => {
      const b = el.getBoundingClientRect();
      return shown(el) && b.right + scrollX > 0 && b.bottom + scrollY > 0 && ![el, el.parentElement, el.parentElement?.parentElement].some((n) => n && n.clientWidth === 1 && n.clientHeight === 1);
    };
    // The menu link to the page itself. A logo, a language switch and a link that only opens a menu are not one.
    const path = (address: { pathname: string }) => address.pathname.replace(/\/$/, '');
    const pageLink = (el: Element, links: HTMLElement[], region: string) => {
      const page = path(location);
      const locale = /^\/[a-z]{2}(-[a-z]{2,4})?(?=\/|$)/i;
      if (region === 'footer' || !page.replace(locale, '') || /^#!?\//.test(location.hash)) return undefined;
      const translated = links.some((a) => a instanceof HTMLAnchorElement && path(a) !== page && (locale.test(page) || locale.test(path(a))) && path(a).replace(locale, '') === page.replace(locale, ''));
      if (translated) return undefined;
      const same = links.filter((a): a is HTMLAnchorElement => a instanceof HTMLAnchorElement && /^[^#]+$/.test(a.getAttribute('href') ?? '') &&
        a.origin === location.origin && path(a) === page && a.search === location.search && !a.hreflang && words(a).length > 2 &&
        !(region === 'header' && a === [...el.querySelectorAll('a[href]')].find(inSight)));
      return same.length === 1 ? same[0] : undefined;
    };
    const linksIn = (el: Element) => [...el.querySelectorAll('a[href], button')].filter((a) => inSight(a) && words(a) && words(a).length <= 40) as HTMLElement[];
    const top = (el: Element) => el.getBoundingClientRect().top + scrollY;
    const all = (selector: string) => [...document.querySelectorAll(selector)].filter((el) => shown(el) && !el.closest('dialog, [role="dialog"]')) as HTMLElement[];

    // A cookie notice can push the page's own header down.
    const own = all('header, [role="banner"]').find((el) => !el.closest('main, article, section'));
    const bars = all('header, nav, [role="banner"], [role="navigation"]').map((el) => {
      let bar = el;
      while (bar.parentElement && bar.parentElement !== document.body && bar.getBoundingClientRect().width < innerWidth * 0.95 && bar.parentElement.getBoundingClientRect().height <= 200) bar = bar.parentElement;
      return bar;
    }).filter((el) => {
      const b = el.getBoundingClientRect();
      const pushed = own && el.contains(own) && top(el) < innerHeight / 2 && !el.querySelector('h1') && linksIn(el).length > 1;
      return (top(el) < 200 || pushed) && b.width >= innerWidth * 0.6 && b.height >= 32 && b.height <= 200 && [...el.querySelectorAll('a[href], button')].filter(inSight).length > (el.matches('header, [role="banner"]') && !el.closest('main, article, section') ? 0 : 1);
    });
    const header = bars.sort((a, b) => linksIn(b).length - linksIn(a).length || a.getBoundingClientRect().height - b.getBoundingClientRect().height)[0];
    // A header can be several bars on top of each other. A row is what the last full-width box paints there.
    const rowsOf = (main: HTMLElement) => {
      const box = (el: Element) => { const b = el.getBoundingClientRect(); return { from: b.top + scrollY, to: b.bottom + scrollY, bar: b.left <= innerWidth * 0.05 && b.right >= innerWidth * 0.95 && b.height > 2 && b.height <= 320 }; };
      const lifted = (el: Element) => /absolute|fixed|sticky/.test(getComputedStyle(el).position);
      const bars = [main, main.closest('header, [role="banner"]'), ...all('header, nav, [role="banner"], [role="navigation"]').sort((a, b) => top(a) - top(b))]
        .filter((el): el is HTMLElement => !!el && box(el).bar && (el === main || el.contains(main) || !el.closest('main, article') && !el.querySelector('h1') &&
            !(lifted(main) && box(el).from < box(main).to - 2 && box(el).to > box(main).from + 2)));
      let end = box(main).to;
      const near = bars.filter((el) => { const { from, to } = box(el); if (from > end + 2) return false; end = Math.max(end, to); return true; });
      const parts = new Set<Element>();
      const over: { from: number; to: number }[] = [];
      const filled = (el: Element, pseudo?: string) => { const s = getComputedStyle(el, pseudo); return s.backgroundImage !== 'none' || !clear(s.backgroundColor); };
      for (const el of near) {
        for (let n: Element | null = el; n && n !== document.body && box(n).bar; n = n.parentElement) parts.add(n);
        // A panel that is lifted out of the page or cut off by its parent is not a row.
        const inside = (n: Element) => { for (let up: Element | null = n; up && up !== el; up = up.parentElement) if (lifted(up) || up !== n && getComputedStyle(up).overflow !== 'visible' && box(n).to > box(up).to + 1 || getComputedStyle(up).clipPath !== 'none') return false; return true; };
        for (const n of [...el.querySelectorAll('*')].slice(0, 500)) {
          if (!box(n).bar) continue;
          if (inside(n)) parts.add(n); else if (shown(n) && filled(n)) over.push({ from: Math.max(box(n).from, box(el).from), to: Math.min(box(n).to, box(el).to) });
        }
      }
      const painted = [...parts].filter((el) => box(el).bar && shown(el) && (image(el) || !clear(getComputedStyle(el).backgroundColor)))
        .sort((a, b) => a.compareDocumentPosition(b) & 4 ? -1 : 1).slice(0, 40).map((el) => ({ ...box(el), fill: image(el) ? '' : getComputedStyle(el).backgroundColor }));
      for (const el of parts) for (const pseudo of ['::before', '::after']) {
        const { content, position, height } = getComputedStyle(el, pseudo);
        if (content !== 'none' && position === 'absolute' && parseFloat(height) > 2 && filled(el, pseudo)) over.push(box(el));
      }
      const rows: { backgroundColor: string; height: number }[] = [];
      const edges = [...new Set(painted.flatMap(({ from, to }) => [Math.max(0, from), to]))].sort((a, b) => a - b);
      if (over.some(({ from, to }) => to - from > 2)) return rows;
      for (const [i, to] of edges.slice(1).entries()) {
        const from = edges[i];
        const backgroundColor = to - from > 2 ? painted.filter((part) => part.from <= from && part.to >= to).pop()?.fill : undefined;
        const last = rows[rows.length - 1];
        if (backgroundColor === '') return [];
        if (!backgroundColor) continue;
        if (last?.backgroundColor === backgroundColor) last.height += to - from; else rows.push({ backgroundColor, height: to - from });
      }
      return rows.slice(0, 6).map((row) => ({ ...row, height: Math.round(row.height) }));
    };
    const sidebar = all('aside, nav, [role="navigation"], [role="menu"]').filter((el) => {
      const b = el.getBoundingClientRect();
      return !header?.contains(el) && b.width >= 120 && b.width <= 400 && b.height >= 240 && b.left < innerWidth * 0.35 && !el.closest('footer') && linksIn(el).length > 3;
    }).sort((a, b) => linksIn(b).length - linksIn(a).length)[0];
    const wide = (el: Element) => el.getBoundingClientRect().width >= innerWidth * 0.6 && !el.closest('article');
    const pinned = (el: Element | null): boolean => !!el && (/fixed|sticky/.test(getComputedStyle(el).position) || pinned(el.parentElement));
    const last = (el: Element) => top(el) > innerHeight / 2 && top(el) + el.getBoundingClientRect().height > document.documentElement.scrollHeight - 8 &&
      !pinned(el) && !el.parentElement?.closest('main, section, blockquote, figure');
    const nameOf = (el: Element) => `${el.id} ${el.getAttribute('class') ?? ''}`;
    const footer = all('footer, [role="contentinfo"]').filter((el) => wide(el) && (linksIn(el).length || last(el) && (words(el) || el.querySelector('a[href]')))).pop()
      ?? all('[class*="footer" i], [id*="footer" i]').find((el) => wide(el) && last(el) && !/card|modal|dialog|cookie|consent|with-footer/i.test(nameOf(el)) &&
        el.getBoundingClientRect().height <= innerHeight * 1.2 && !el.querySelector('main, article, h1') && linksIn(el).length > 1);

    const describe = (region: string, el: HTMLElement) => {
      const links = linksIn(el);
      const plain = links.filter((a) => a.matches('a[href]') && clear(getComputedStyle(a).backgroundColor) && a.getAttribute('aria-current') !== 'page');
      // Icons can carry words for screen readers only, and the logo is not a menu link.
      const worded = plain.filter((a) => words(a) && [...a.childNodes].some((c) => c.nodeType === 3 ? c.textContent!.trim() : c instanceof Element && words(c) && seen(c)) && !((a as HTMLAnchorElement).origin === location.origin && (a as HTMLAnchorElement).pathname === '/' && !(a as HTMLAnchorElement).hash && !(a as HTMLAnchorElement).search));
      const common = most(worded.length ? worded : plain.length ? plain : links, (a) => Object.values(textLook(deepest(a))).join('|'));
      const marked = links.filter((a) => a.matches('[aria-current="page"], [aria-current="true"]') && !(a.querySelector('svg, img') && ((a as HTMLAnchorElement).pathname === '/' || a.getAttribute('href') === '/')));
      const named = links.filter((a) => [a, a.closest('li')].some((n) => n && el.contains(n) && /(^|[\s_-])(active|current|selected)(\s|$)/.test(n.getAttribute('class') ?? '')));
      const current = marked[0] ?? (named.length === 1 ? named[0] : pageLink(el, links, region));
      const s = getComputedStyle(el);
      const link = common[0] ?? links[0];
      // A header can hold two bars; the colour is the one behind its links.
      const bar = el.getBoundingClientRect();
      const over = (a: DOMRect, b: DOMRect) => a.top < b.bottom && a.bottom > b.top && a.left < b.right && a.right > b.left;
      const painted = [el, ...el.querySelectorAll('*')].filter((n) => (link || shown(n) && over(n.getBoundingClientRect(), bar)) && (!clear(getComputedStyle(n).backgroundColor) || image(n)) && n.getBoundingClientRect().width >= el.getBoundingClientRect().width * 0.95 && (!link || n.contains(link))).pop();
      const held = [el, ...(function* () { for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) yield n; })()]
        .find((n) => /sticky|fixed/.test(getComputedStyle(n).position));
      const boxes = links.map((a) => a.getBoundingClientRect());
      const step = boxes.slice(0, 300).reduce((least, a) => boxes.slice(0, 300).reduce((low, b) => {
        const space = region === 'sidebar' ? (Math.abs(a.left - b.left) < 4 ? b.top - a.bottom : -1) : (Math.abs(a.top - b.top) < 4 ? b.left - a.right : -1);
        return space >= 0 && space < low ? space : low;
      }, least), Infinity);
      const holder = current && [current, current.closest('li')].find((n) => n && el.contains(n) && (!clear(getComputedStyle(n).backgroundColor) || line(getComputedStyle(n), 'Bottom') || line(getComputedStyle(n), 'Left')));
      const mark = current ? getComputedStyle(holder ?? current) : null;
      const paintedImage = painted ? image(painted) : null;
      const rows = region === 'header' ? rowsOf(el) : [];
      return {
        els: common,
        data: {
          region,
          box: { width: Math.round(el.getBoundingClientRect().width), height: Math.round(el.getBoundingClientRect().height) },
          backgroundColor: !painted ? behind(el) : clear(getComputedStyle(painted).backgroundColor) ? null : getComputedStyle(painted).backgroundColor,
          ...(paintedImage && { backgroundImage: paintedImage }),
          border: region === 'header' ? line(s, 'Bottom') : region === 'footer' ? line(s, 'Top') : line(s, 'Right'),
          boxShadow: drawnShadow(s),
          position: held ? getComputedStyle(held).position : 'static',
          blur: [el, held].some((n) => n && getComputedStyle(n).backdropFilter?.includes('blur')),
          ...(rows.length > 1 && { rows }),
          links: links.length,
          gap: Number.isFinite(step) ? `${Math.round(step)}px` : null,
          states: { default: link ? { ...textLook(deepest(link)), padding: getComputedStyle(link).padding } : {} },
          current: mark ? { ...textLook(deepest(current!)), backgroundColor: clear(mark.backgroundColor) ? null : mark.backgroundColor, border: line(mark, 'Bottom') ?? line(mark, 'Left') } : null,
        },
      };
    };
    const found = ([['header', header], ['sidebar', sidebar], ['footer', footer]] as [string, HTMLElement | undefined][])
      .filter(([, el]) => el).map(([region, el]) => describe(region, el!)).filter(({ els, data }) => els.length || data.region !== 'sidebar');
    return { data: found.map((n) => n.data), els: found.map((n) => n.els) };
  }, { shared: SHARED }), (data) => data, (data) => {
    const safe = checked(data) as unknown;
    return (Array.isArray(safe) ? safe : []).map(({ rows, ...nav }) => {
      const bars = Array.isArray(rows) ? rows.filter((row) => row && typeof row === 'object').slice(0, 6) : [];
      return bars.length > 1 ? { ...nav, rows: bars } : nav;
    });
  }) as Promise<NavigationStyle[]>;
}

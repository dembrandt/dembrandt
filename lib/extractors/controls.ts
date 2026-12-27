import type { Page } from 'playwright-core';
import { remember } from './components.js';
import { boxed, checked, SHARED } from './surfaces.js';
import type { AccordionStyle, IconButtonStyle, TabsStyle } from '../types.js';

export interface Controls { iconButtons: IconButtonStyle[]; tabs: TabsStyle[]; accordions: AccordionStyle[] }

const MAX = 4;

/** Icon-only buttons, tab lists and accordion rows. Found from what they are to a screen reader, never by a click. */
export async function extractControls(page: Page): Promise<Controls> {
  return remember(await page.evaluateHandle(({ shared, max }) => {
    const { clear, shown, textLook, words, line, drawnShadow, seen, deepest } =
      new Function(`${shared}; return { clear, shown, textLook, words, line, drawnShadow, seen, deepest };`)();
    const all = (selector: string) => ([...document.querySelectorAll(selector)] as HTMLElement[]).filter((el) => shown(el) && !el.closest('dialog, [role="dialog"], [role="alertdialog"]'));
    const size = (el: Element) => { const b = el.getBoundingClientRect(); return { width: Math.round(b.width), height: Math.round(b.height) }; };
    const fill = (el: Element) => { const c = getComputedStyle(el).backgroundColor; return clear(c) ? null : c; };
    const around = (s: CSSStyleDeclaration) => { const sides = ['Top', 'Right', 'Bottom', 'Left'].map((side) => line(s, side)); return sides.every((side) => side && side === sides[0]) ? sides[0] : null; };
    const look = (el: Element) => {
      const s = getComputedStyle(el);
      return { backgroundColor: fill(el), border: around(s) ?? 'none', ...(!around(s) && line(s, 'Bottom') && { borderBottom: line(s, 'Bottom') }), boxShadow: drawnShadow(s) ?? 'none', borderRadius: s.borderRadius, padding: s.padding };
    };
    const labelled = (el: Element) => ({ ...look(el), ...textLook(deepest(el)) });
    const alike = <T>(items: T[], key: (item: T) => unknown) => {
      const groups = new Map<string, T[]>();
      for (const item of items) { const k = JSON.stringify(key(item)); groups.set(k, [...(groups.get(k) ?? []), item]); }
      return [...groups.values()].sort((a, b) => b.length - a.length);
    };
    const nameOf = (el: Element) => (el.getAttribute('aria-label') || el.getAttribute('title') || (el.textContent ?? '')).trim().replace(/\s+/g, ' ').slice(0, 60);

    const iconIn = (el: Element) => [...el.querySelectorAll('svg, img, i, span')].find((n) => {
      const b = n.getBoundingClientRect();
      return b.width >= 8 && b.height >= 8 && b.width <= 48 && b.height <= 48 && shown(n) && (n.matches('svg, img') || /icon|symbol|awesome|glyph/i.test(getComputedStyle(n).fontFamily));
    });
    const readable = (el: Element) => [el, ...el.querySelectorAll('*')].some((n) => [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent!.trim()) && seen(n) && n.getBoundingClientRect().height > 2);
    const icons = all('button, [role="button"], a[href]').filter((el) => {
      const { width, height } = size(el);
      if (width < 16 || height < 16 || width > 80 || height > 80 || Math.max(width, height) > Math.min(width, height) * 1.5) return false;
      if (el.matches('a') && !fill(el) && !around(getComputedStyle(el))) return false;
      return !!iconIn(el) && !readable(el);
    });
    const iconButtons = alike(icons, (el) => [look(el), size(el)]).slice(0, max).map((els) => ({
      els,
      data: { count: els.length, text: nameOf(els[0]), box: size(els[0]), icon: size(iconIn(els[0])!), states: { default: { ...look(els[0]), color: getComputedStyle(els[0]).color } } },
    }));

    const lists = all('[role="tablist"]').map((list) => {
      const tabs = ([...list.querySelectorAll('[role="tab"]')] as HTMLElement[]).filter((tab) => shown(tab) && readable(tab));
      const selected = tabs.filter((tab) => tab.getAttribute('aria-selected') === 'true');
      return { list, tabs, selected: selected.length === 1 ? selected[0] : undefined, rest: tabs.filter((tab) => tab.getAttribute('aria-selected') !== 'true') };
    }).filter(({ tabs, rest }) => tabs.length > 1 && rest.length);
    const tabs = alike(lists, ({ list, rest, selected }) => [look(list), labelled(rest[0]), selected && labelled(selected)]).slice(0, max).map((group) => {
      const { list, tabs, selected, rest } = group[0];
      const [a, b] = tabs.map((tab) => tab.getBoundingClientRect());
      const gap = Math.abs(a.top - b.top) < 4 ? b.left - a.right : b.top - a.bottom;
      const bar = look(list);
      return {
        els: group.flatMap((one) => one.rest),
        data: { count: group.length, tabs: tabs.length, text: words(rest[0]).slice(0, 60), box: size(rest[0]), gap: gap >= 0 ? `${Math.round(gap)}px` : null, backgroundColor: bar.backgroundColor, border: bar.borderBottom ?? (bar.border === 'none' ? null : bar.border),
          states: { default: labelled(rest[0]) }, selected: selected ? labelled(selected) : null },
      };
    });

    const rows = all('details > summary, :is(h2, h3, h4, h5, h6, [role="heading"]) > button[aria-expanded], button[aria-expanded][aria-controls]')
      .filter((el) => !el.closest('nav, header, footer, [role="navigation"], [role="banner"], [role="menu"]') && !/^(true|menu|listbox|dialog)$/.test(el.getAttribute('aria-haspopup') ?? '') && el.getBoundingClientRect().width >= 240 && words(el).length > 2);
    const open = (el: Element) => el.getAttribute('aria-expanded') === 'true' || (el.parentElement as HTMLDetailsElement | null)?.open === true;
    const type = (el: Element) => { const { fontFamily, fontSize } = textLook(deepest(el)); return JSON.stringify([fontFamily, fontSize, size(el).width]); };
    const closed = rows.filter((el) => !open(el));
    // An open row can look different, so it is matched with the closed rows of its type and width.
    const accordions = alike([...closed, ...rows.filter(open)], (el) => { const row = open(el) ? closed.find((c) => type(c) === type(el)) ?? el : el; return [labelled(row), size(row).width]; }).filter((els) => els.length > 1).slice(0, max).map((els) => {
      const divider = (el: Element) => { for (let n: Element | null = el, i = 0; n && i < 4; n = n.parentElement, i++) { const s = getComputedStyle(n), drawn = line(s, 'Bottom') ?? line(s, 'Top'); if (drawn) return drawn; if (n.contains(els.find((o) => o !== el)!)) break; } return null; };
      return { els, data: { count: els.length, text: words(els[0]).slice(0, 60), box: size(els[0]), border: divider(els[0]), states: { default: labelled(els[0]) } } };
    });

    return {
      data: { iconButtons: iconButtons.map((x) => x.data), tabs: tabs.map((x) => x.data), accordions: accordions.map((x) => x.data) },
      els: [...iconButtons, ...tabs, ...accordions].map((x) => x.els),
    };
  }, { shared: SHARED, max: MAX }), (data) => Object.values(data).flat(), (data) => {
    const { iconButtons, tabs, accordions } = checked(data) as unknown as Controls;
    return { iconButtons: boxed(iconButtons, true), tabs: boxed(tabs, true), accordions: boxed(accordions, true) } as typeof data;
  }) as unknown as Promise<Controls>;
}

import { LABEL } from './label.js';
import { isDeepStrictEqual } from 'node:util';
import type { CDPSession, ElementHandle, JSHandle, Page } from 'playwright-core';
import { elementsOf } from './components.js';
import { pointerAway, sampleInteractive, saveScroll, transitionsSettled, uncover } from './interactive-sample.js';
import type { CssState } from '../types.js';

type Entry = { states?: Record<string, CssState | null>; disabled?: boolean };
type Components = { buttons: Entry[]; inputs: object; links: Entry[]; badges: object; cards?: object[]; navigation?: object[]; iconButtons?: object[]; tabs?: object[]; accordions?: object[] };
type Look = Record<string, string>;

const MAX_BADGES = 8;
/** What tabs, accordions and icon buttons may add to the run. */
const LAST_MS = 2_500;
/** Elements tried per entry until one answers the pointer: a logo can look like the menu links and have no hover. */
const TRIES = 3;
const SLOT = 'dembrandt.state';

/**
 * The look once it has held still for two reads, null when it keeps changing.
 * Animations that are not among `own`, the page's before the state, are taken to their end.
 */
async function settledLook(el: ElementHandle<Element>, label: ElementHandle<Element>, own?: JSHandle<Animation[]>): Promise<Look | null> {
  const read = () => el.evaluate(async (node, { known, label }) => {
    await new Promise<void>((done) => { setTimeout(done, 25); requestAnimationFrame(() => done()); });
    for (const a of known ? [...node.getAnimations(), ...label.getAnimations()] : []) {
      if (known!.includes(a) || a.timeline !== document.timeline) continue;
      try { a.finish(); } catch { /* an endless one has no end */ }
    }
    const s = getComputedStyle(node);
    const drawn = (width: string, style: string, value: string) => (parseFloat(width) > 0 && style !== 'none' ? value : 'none');
    return {
      backgroundColor: s.backgroundColor,
      backgroundImage: s.backgroundImage.includes('gradient(') && !s.backgroundImage.includes('url(') ? s.backgroundImage : 'none',
      color: getComputedStyle(label).color,
      border: drawn(s.borderTopWidth, s.borderTopStyle, `${s.borderWidth} ${s.borderStyle} ${s.borderColor}`),
      boxShadow: s.boxShadow,
      outline: drawn(s.outlineWidth, s.outlineStyle, `${s.outlineColor} ${s.outlineStyle} ${s.outlineWidth}`),
      textDecoration: s.textDecorationLine,
      transform: s.transform,
      scale: s.scale,
      translate: s.translate,
      opacity: s.opacity,
    };
  }, { known: own, label });
  const deadline = Date.now() + 600;
  let last: Look | null = null;
  while (Date.now() < deadline) {
    await transitionsSettled(label);
    const look = await read();
    if (last && isDeepStrictEqual(look, last)) return look;
    last = look;
  }
  return null;
}

/** The words of a control can sit in a child with a colour of its own. A child that changes colour without end has none to read. */
async function labelOf(el: ElementHandle<Element>): Promise<ElementHandle<Element>> {
  const label = await el.evaluateHandle((node, source) => {
    const words = new Function(`${source}; return deepest;`)()(node) as Element;
    const recolors = (a: Animation) => a.playState === 'running' && a.effect instanceof KeyframeEffect && a.effect.getComputedTiming().endTime === Infinity && a.effect.getKeyframes().some((k) => 'color' in k);
    return words.getAnimations().some(recolors) ? node : words;
  }, LABEL).catch(() => null);
  return label?.asElement() ?? el;
}

/** Holds :active on the element without a press, so nothing is clicked. Returns the undo. */
async function forceActive(cdp: CDPSession, el: ElementHandle<Element>): Promise<() => Promise<unknown>> {
  await el.evaluate((node, slot) => { (window as unknown as Record<symbol, Element>)[Symbol.for(slot)] = node; }, SLOT);
  try {
    const { result } = await cdp.send('Runtime.evaluate', { expression: `window[Symbol.for('${SLOT}')]` });
    const { nodeId } = await cdp.send('DOM.requestNode', { objectId: result.objectId! });
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['active'] });
    return () => cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
  } finally {
    await el.evaluate((_, slot) => { delete (window as unknown as Record<symbol, Element>)[Symbol.for(slot)]; }, SLOT);
  }
}

/** uncover() has made this point reachable, so there is no need to wait for a still page as hover() does. */
async function pointTo(page: Page, el: ElementHandle<Element>): Promise<void> {
  const at = await el.evaluate((node) => {
    const r = [...node.getClientRects()].find((b) => b.width > 0 && b.height > 0)!;
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.mouse.move(at.x, at.y);
}

/** What the state changed, as far as it was gone afterwards. Undefined when nothing that changed went back. */
function changes(look: Look, rest: Look, after: Look = rest): CssState | null | undefined {
  const changed = Object.entries(look).filter(([key, value]) => value !== rest[key]);
  const undone = changed.filter(([key]) => rest[key] === after[key]);
  return undone.length ? Object.fromEntries(undone) : changed.length ? undefined : null;
}

/** Adds the states of one element to the entry. False when the element does not hold still by itself. */
async function measure(page: Page, cdp: CDPSession | null, el: ElementHandle<Element>, entry: Entry, full: boolean, byWords: boolean): Promise<boolean> {
  const states = (entry.states ??= {});
  const add = (name: string, state: CssState | null | undefined) => {
    if (state !== undefined) states[name] = state ?? states[name] ?? null;
  };
  // Scripts often answer the pointer after a short delay.
  const lookUnless = async (old: Look, same: boolean, tries: number) => {
    let look = await settledLook(el, label, own);
    for (let i = 0; i < tries && look && isDeepStrictEqual(look, old) === same; i++) {
      await page.waitForTimeout(120);
      look = await settledLook(el, label, own);
    }
    return look;
  };
  await pointerAway(page, el);
  // Chosen once, at rest: words that only show on hover are not the label.
  let label = byWords ? await labelOf(el) : el;
  let rest = await settledLook(el, label);
  if (!rest && byWords) rest = await settledLook(el, label = el);
  if (!rest) return false;
  const own = await el.evaluateHandle((node, label) => [...node.getAnimations(), ...label.getAnimations()], label);

  await pointTo(page, el);
  const hover = await lookUnless(rest, true, 1);
  let press: Look | null = null;
  if (full && cdp && hover) {
    const release = await forceActive(cdp, el);
    try { press = await settledLook(el, label, own); } finally { await release(); }
  }
  await pointerAway(page, el);
  const after = await lookUnless(rest, false, 3);
  if (!after) return true;
  if (hover) add('hover', changes(hover, rest, after));
  if (hover && press) add('active', isDeepStrictEqual(press, hover) ? null : changes(press, rest, after));

  if (full && !states.focus) {
    await el.evaluate((node) => (node as HTMLElement).focus({ preventScroll: true }));
    try {
      const focus = await settledLook(el, label, own);
      if (focus) add('focus', changes(focus, after));
    } finally {
      await el.evaluate((node) => (node as HTMLElement).blur());
    }
  }
  return true;
}

/**
 * Puts real hover, focus and press styles on the extracted components, read from
 * a reachable element of each entry. A state is null when nothing changes (for a
 * press: nothing more than on hover) and absent when it was not measured.
 */
export async function measureComponentStates(page: Page, components: Components, options: { budgetMs?: number } = {}): Promise<void> {
  let deadline = Date.now() + (options.budgetMs ?? 10_000), shortened = false;
  const badges = (components.badges as { all?: Entry[] }).all ?? [];
  const jobs = [
    ...components.buttons.slice(0, 8).map((entry) => ({ entry, full: true, byWords: true })),
    ...Object.values(components.inputs).flat().map((entry: Entry) => ({ entry, full: false })),
    ...components.links.map((entry) => ({ entry, full: true })),
    ...(components.navigation ?? []).map((entry: Entry) => ({ entry, full: false, byWords: true })),
    ...(components.cards ?? []).map((entry: Entry) => ({ entry, full: false })),
    ...badges.slice(0, MAX_BADGES).map((entry) => ({ entry, full: false })),
    ...components.buttons.slice(8).map((entry) => ({ entry, full: true, byWords: true })),
    ...[components.tabs, components.accordions, components.iconButtons].flatMap((list) => (list ?? []) as Entry[]).map((entry) => ({ entry, full: false, byWords: !('icon' in entry), last: true })),
  ];
  const cdp = await page.context().newCDPSession(page).catch(() => null);
  try {
    await cdp?.send('DOM.enable');
    await cdp?.send('CSS.enable');
    await cdp?.send('DOM.getDocument');
    // A key press makes the browser draw focus rings, as for a keyboard user. Shift moves nothing.
    await page.keyboard.press('Shift');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    for (const { entry, full, byWords = false, last = false } of jobs as { entry: Entry; full: boolean; byWords?: boolean; last?: boolean }[]) {
      if (last && !shortened) { deadline = Math.min(deadline, Date.now() + LAST_MS); shortened = true; }
      const controls = entry.disabled || Date.now() >= deadline ? null : await elementsOf(entry);
      if (!controls) continue;
      const restoreScroll = await saveScroll(controls);
      for (const el of await sampleInteractive(controls, { limit: last ? 1 : TRIES, scroll: true })) {
        if (entry.states?.hover || Date.now() >= deadline) break;
        const cover = await uncover(el);
        // An element the page replaced keeps the states it has.
        const still = await measure(page, cdp, el, entry, full, byWords).catch(() => true);
        await cover();
        if (!still) break;
      }
      await restoreScroll();
    }
  } finally {
    await cdp?.detach().catch(() => {});
    await page.mouse.move(0, 0).catch(() => {});
  }
}

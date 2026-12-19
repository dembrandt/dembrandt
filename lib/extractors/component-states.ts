import { isDeepStrictEqual } from 'node:util';
import type { CDPSession, ElementHandle, Page } from 'playwright-core';
import { elementsOf } from './components.js';
import { pointerAway, sampleInteractive, saveScroll, transitionsSettled, uncover } from './interactive-sample.js';
import type { CssState } from '../types.js';

type Entry = { states?: Record<string, CssState | null>; disabled?: boolean };
type Components = { buttons: Entry[]; inputs: object; links: Entry[]; badges: object };
type Look = Record<string, string>;

const MAX_BADGES = 8;
/** Elements tried per entry until one answers the pointer: a logo can look like the menu links and have no hover. */
const TRIES = 3;
const SLOT = 'dembrandt.state';

/** The look once it has held still for two reads, animations taken to their end. Null when it keeps changing. */
async function settledLook(el: ElementHandle<Element>): Promise<Look | null> {
  const read = () => el.evaluate(async (node) => {
    await new Promise<void>((done) => { setTimeout(done, 25); requestAnimationFrame(() => done()); });
    for (const a of node.getAnimations()) try { a.finish(); } catch { /* an endless one has no end */ }
    const s = getComputedStyle(node);
    const drawn = (width: string, style: string, value: string) => (parseFloat(width) > 0 && style !== 'none' ? value : 'none');
    return {
      backgroundColor: s.backgroundColor,
      backgroundImage: s.backgroundImage.includes('gradient(') && !s.backgroundImage.includes('url(') ? s.backgroundImage : 'none',
      color: s.color,
      border: drawn(s.borderTopWidth, s.borderTopStyle, `${s.borderWidth} ${s.borderStyle} ${s.borderColor}`),
      boxShadow: s.boxShadow,
      outline: drawn(s.outlineWidth, s.outlineStyle, `${s.outlineColor} ${s.outlineStyle} ${s.outlineWidth}`),
      textDecoration: s.textDecorationLine,
      transform: s.transform,
      scale: s.scale,
      translate: s.translate,
      opacity: s.opacity,
    };
  });
  const deadline = Date.now() + 600;
  let last: Look | null = null;
  while (Date.now() < deadline) {
    await transitionsSettled(el);
    const look = await read();
    if (last && isDeepStrictEqual(look, last)) return look;
    last = look;
  }
  return null;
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

function changes(look: Look, rest: Look, after: Look = rest): CssState | null {
  const changed = Object.entries(look).filter(([key, value]) => value !== rest[key] && rest[key] === after[key]);
  return changed.length ? Object.fromEntries(changed) : null;
}

/** Adds the states of one element to the entry. A look that does not settle adds none. */
async function measure(page: Page, cdp: CDPSession | null, el: ElementHandle<Element>, entry: Entry, full: boolean): Promise<void> {
  const states = (entry.states ??= {});
  await pointerAway(page, el);
  const rest = await settledLook(el);
  if (!rest) return;

  await pointTo(page, el);
  const hover = await settledLook(el);
  let press: Look | null = null;
  if (full && cdp && hover) {
    const release = await forceActive(cdp, el);
    try { press = await settledLook(el); } finally { await release(); }
  }
  await pointerAway(page, el);
  const after = await settledLook(el);
  if (!after) return;
  if (hover) states.hover = changes(hover, rest, after);
  if (hover && press) states.active = isDeepStrictEqual(press, hover) ? null : changes(press, rest, after);

  if (full && !states.focus) {
    await el.evaluate((node) => (node as HTMLElement).focus({ preventScroll: true }));
    try {
      const focus = await settledLook(el);
      if (focus) states.focus = changes(focus, after);
    } finally {
      await el.evaluate((node) => (node as HTMLElement).blur());
    }
  }
}

/**
 * Puts real hover, focus and press styles on the extracted components, read from
 * a reachable element of each entry. A state is null when nothing changes (for a
 * press: nothing more than on hover) and absent when it was not measured.
 */
export async function measureComponentStates(page: Page, components: Components, options: { budgetMs?: number } = {}): Promise<void> {
  const deadline = Date.now() + (options.budgetMs ?? 10_000);
  const badges = (components.badges as { all?: Entry[] }).all ?? [];
  const jobs = [
    ...components.buttons.map((entry) => ({ entry, full: true })),
    ...Object.values(components.inputs).flat().map((entry: Entry) => ({ entry, full: false })),
    ...components.links.map((entry) => ({ entry, full: true })),
    ...badges.slice(0, MAX_BADGES).map((entry) => ({ entry, full: false })),
  ];
  const cdp = await page.context().newCDPSession(page).catch(() => null);
  try {
    await cdp?.send('DOM.enable');
    await cdp?.send('CSS.enable');
    await cdp?.send('DOM.getDocument');
    // A key press makes the browser draw focus rings, as for a keyboard user. Shift moves nothing.
    await page.keyboard.press('Shift');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    for (const { entry, full } of jobs) {
      const controls = entry.disabled || Date.now() >= deadline ? null : await elementsOf(entry);
      if (!controls) continue;
      const restoreScroll = await saveScroll(controls);
      for (const el of await sampleInteractive(controls, { limit: TRIES, scroll: true })) {
        if (entry.states?.hover || Date.now() >= deadline) break;
        const cover = await uncover(el);
        // An element the page replaced keeps the states it has.
        await measure(page, cdp, el, entry, full).catch(() => {});
        await cover();
      }
      await restoreScroll();
    }
  } finally {
    await cdp?.detach().catch(() => {});
    await page.mouse.move(0, 0).catch(() => {});
  }
}

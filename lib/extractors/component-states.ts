import { isDeepStrictEqual } from 'node:util';
import type { CDPSession, ElementHandle, Page } from 'playwright-core';
import { elementsOf } from './components.js';
import { pointerAway, sampleInteractive, saveScroll, transitionsSettled, uncover } from './interactive-sample.js';
import type { CssState } from '../types.js';

type Entry = { states?: Record<string, CssState | null>; disabled?: boolean };
type Components = { buttons: Entry[]; inputs: object; links: Entry[]; badges: object };
type Look = Record<string, string>;

const MAX_BADGES = 8;
const SLOT = 'dembrandt.state';

const readLook = (el: ElementHandle<Element>): Promise<Look> => el.evaluate((node) => {
  const s = getComputedStyle(node);
  const drawn = (width: string, style: string, value: string) => (parseFloat(width) > 0 && style !== 'none' ? value : 'none');
  return {
    backgroundColor: s.backgroundColor,
    backgroundImage: s.backgroundImage,
    color: s.color,
    border: drawn(s.borderTopWidth, s.borderTopStyle, `${s.borderWidth} ${s.borderStyle} ${s.borderColor}`),
    boxShadow: s.boxShadow,
    outline: drawn(s.outlineWidth, s.outlineStyle, `${s.outlineColor} ${s.outlineStyle} ${s.outlineWidth}`),
    textDecoration: s.textDecorationLine,
    transform: s.transform,
    opacity: s.opacity,
  };
});

/** Holds :active on the element without a press, so nothing is clicked. Returns the undo. */
async function forceActive(cdp: CDPSession, el: ElementHandle<Element>): Promise<() => Promise<void>> {
  await el.evaluate((node, slot) => { (window as unknown as Record<symbol, Element>)[Symbol.for(slot)] = node; }, SLOT);
  try {
    const { result } = await cdp.send('Runtime.evaluate', { expression: `window[Symbol.for('${SLOT}')]` });
    const { nodeId } = await cdp.send('DOM.requestNode', { objectId: result.objectId! });
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover', 'active'] });
    return async () => { await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] }); };
  } finally {
    await el.evaluate((_, slot) => { delete (window as unknown as Record<symbol, Element>)[Symbol.for(slot)]; }, SLOT);
  }
}

/** Two frames let the page's own scripts answer the state; a hidden tab draws none. */
async function settle(el: ElementHandle<Element>): Promise<void> {
  await el.evaluate(() => new Promise<void>((done) => {
    setTimeout(done, 100);
    requestAnimationFrame(() => requestAnimationFrame(() => done()));
  }));
  await transitionsSettled(el);
}

/** The properties a state changes: gone again once it ends, so a change the page makes by itself is not one. */
async function stateOf(el: ElementHandle<Element>, enter: () => Promise<() => Promise<unknown>>): Promise<CssState | null> {
  const rest = await readLook(el);
  const leave = await enter();
  let look: Look;
  try {
    await settle(el);
    look = await readLook(el);
  } finally {
    await leave();
  }
  await settle(el);
  const after = await readLook(el);
  const changed = Object.entries(look).filter(([key, value]) => value !== rest[key] && rest[key] === after[key]);
  return changed.length ? Object.fromEntries(changed) : null;
}

/**
 * Puts real hover, focus and press styles on the extracted components, read from
 * one reachable element per entry. A state is null when nothing changes (for a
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
      if (Date.now() >= deadline) break;
      const controls = entry.disabled ? null : await elementsOf(entry);
      if (!controls) continue;
      const restoreScroll = await saveScroll(controls);
      const [el] = await sampleInteractive(controls, { limit: 1, scroll: true });
      if (el) {
        const states = (entry.states ??= {});
        const cover = await uncover(el);
        try {
          await pointerAway(page, el);
          await settle(el);
          states.hover = await stateOf(el, async () => {
            await el.hover({ timeout: 1000 });
            return () => pointerAway(page, el);
          });
          if (full) {
            states.focus = await stateOf(el, async () => {
              await el.evaluate((node) => (node as HTMLElement).focus({ preventScroll: true }));
              return () => el.evaluate((node) => (node as HTMLElement).blur());
            });
            if (cdp) {
              const pressed = await stateOf(el, () => forceActive(cdp, el));
              states.active = isDeepStrictEqual(pressed, states.hover) ? null : pressed;
            }
          }
        } catch { /* an element the page replaced or blocked keeps the states it has */ } finally {
          await cover();
        }
      }
      await restoreScroll();
    }
  } finally {
    await cdp?.detach().catch(() => {});
    await page.mouse.move(0, 0).catch(() => {});
  }
}

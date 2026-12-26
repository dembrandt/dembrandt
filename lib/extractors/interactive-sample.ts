import type { ElementHandle, JSHandle, Page } from 'playwright-core';

type Controls = JSHandle<Element[]>;
type Undo = () => Promise<void>;

/**
 * Runs in the page. Returns an undo when the element can be reached, null when it
 * cannot. With `move`, it is scrolled into view if needed and fixed layers over it
 * are hidden until the undo; a layer that contains the element never is.
 */
const reacher = () => (el: Element, move: boolean): (() => void) | null => {
  const up = (n: Node): Node | null => (n as Element).assignedSlot ?? n.parentNode ?? (n instanceof ShadowRoot ? n.host : null);
  const path = (from: Node) => { const all: Node[] = []; for (let n: Node | null = from; n; n = up(n)) all.push(n); return all; };
  const hidden: Array<{ layer: HTMLElement; value: string; priority: string }> = [];
  const undo = () => {
    for (const { layer, value, priority } of hidden) {
      if (layer.style.display !== 'none' || layer.style.getPropertyPriority('display') !== 'important') continue;
      if (value) layer.style.setProperty('display', value, priority);
      else layer.style.removeProperty('display');
    }
  };
  const own = path(el);
  // A custom element can define its own `labels`.
  const named = (el as HTMLInputElement).labels;
  const labels: Node[] = named instanceof NodeList ? [...named] : [];
  let scrolled = !move;
  while (hidden.length <= 5) {
    // The first line box: the centre of a wrapped link's bounds can miss the link.
    const r = [...el.getClientRects()].find(b => b.width > 0 && b.height > 0);
    if (!r) break;
    const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
    let hit = document.elementFromPoint(x, y);
    for (let depth = 0; depth < 20; depth++) {
      const inner = hit?.shadowRoot?.elementFromPoint(x, y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
    const over = hit ? path(hit) : [];
    // Text passed through a slot reports the shadow host around the element.
    if (over.includes(el) || labels.some(l => over.includes(l)) || (hit?.shadowRoot && own.includes(hit))) return undo;
    const layer = over.filter((n): n is HTMLElement =>
      n instanceof HTMLElement && !own.includes(n) && getComputedStyle(n).position === 'fixed').pop();
    if (!layer || !move) {
      if (scrolled) break;
      scrolled = true;
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      continue;
    }
    hidden.push({ layer, value: layer.style.display, priority: layer.style.getPropertyPriority('display') });
    layer.style.setProperty('display', 'none', 'important');
  }
  undo();
  return null;
};

/** Matches through open shadow roots, in one handle the passes below share. */
export async function findControls(page: Page, selector: string): Promise<Controls> {
  const all = (await page.$$(selector)) as ElementHandle<Element>[];
  return page.evaluateHandle((els): Element[] => els, all);
}

/**
 * One reachable element per distinct look, then per place of a look. `scroll: false` keeps to the current
 * viewport, for passes that share the page with other extractors.
 */
export async function sampleInteractive(controls: Controls, options: { limit: number; scroll: boolean }): Promise<ElementHandle<Element>[]> {
  const reach = await controls.evaluateHandle(reacher);
  const picked = await controls.evaluateHandle((els, { limit, scroll, reach }) => {
    const seen = new Set<string>();
    const tried = new Set<Element>();
    const out: Element[] = [];
    const deadline = performance.now() + 2000;
    const place = (el: Element | null) => `${el?.tagName}.${el?.getAttribute('class')}`;
    // Every look first; the slots left go to equal looks with another class or parent, which can hover differently.
    for (const [el, byPlace] of [false, true].flatMap(p => els.map(e => [e, p] as const))) {
      if (out.length >= limit || performance.now() > deadline) break;
      if (tried.has(el)) continue;
      if (el.matches(':disabled') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const s = getComputedStyle(el);
      const look = [el.tagName, s.color, s.backgroundColor, s.borderColor, s.borderRadius, s.fontSize, s.opacity].join('|');
      const placed = [look, place(el), place(el.parentElement)].join('|');
      if (seen.has(byPlace ? placed : look)) continue;
      tried.add(el);
      const undo = reach(el, scroll);
      if (!undo) continue;
      undo();
      seen.add(look).add(placed);
      out.push(el);
    }
    return out;
  }, { ...options, reach });

  const handles = [...(await picked.getProperties()).values()].map(h => h.asElement());
  return handles.filter((h): h is ElementHandle<Element> => h !== null);
}

/** Records every scroll position above the controls. Returns the undo. */
export async function saveScroll(controls: Controls): Promise<Undo> {
  const saved = await controls.evaluateHandle((els) => {
    const at = new Map<Element, { left: number; top: number }>();
    const seen = new Set<Node>();
    for (const el of els) {
      for (let n: Node | null = el; n && !seen.has(n); n = (n as Element).assignedSlot ?? n.parentNode ?? (n instanceof ShadowRoot ? n.host : null)) {
        seen.add(n);
        if (n instanceof Element) at.set(n, { left: n.scrollLeft, top: n.scrollTop });
      }
    }
    return at;
  });
  return () => saved.evaluate((at) => {
    for (const [el, { left, top }] of at) {
      if (el.scrollLeft !== left || el.scrollTop !== top) el.scrollTo({ left, top, behavior: 'instant' });
    }
  }).catch(() => {});
}

/** Brings the element into view with fixed layers above it hidden. Returns the undo. */
export async function uncover(el: ElementHandle<Element>): Promise<Undo> {
  const reach = await el.evaluateHandle(reacher);
  const undo = await el.evaluateHandle((node, fn) => fn(node, true), reach);
  return () => undo.evaluate((run) => run?.()).catch(() => {});
}

/**
 * Moves the pointer off the element, so a state read next is the resting one. It
 * stays inside the page: leaving it opens exit-intent popups.
 */
export async function pointerAway(page: Page, el: ElementHandle<Element>): Promise<void> {
  const at = await el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    return r.left <= 0 && r.top <= 0 && r.right > 0 && r.bottom > 0 ? { x: 0, y: window.innerHeight - 1 } : { x: 0, y: 0 };
  });
  await page.mouse.move(at.x, at.y).catch(() => {});
  await transitionsSettled(el);
}

/** Takes running CSS transitions on the element and above it to their end, so the next read is the final state. */
export async function transitionsSettled(el: ElementHandle<Element>): Promise<void> {
  await el.evaluate((node) => {
    const path: Element[] = [];
    for (let n: Node | null = node; n; n = n.parentNode ?? (n instanceof ShadowRoot ? n.host : null)) if (n instanceof Element) path.unshift(n);
    // From the outside in: an end colour above starts the transition of the text that inherits it.
    for (const el of path) for (const a of el.getAnimations()) if (a instanceof CSSTransition) a.finish();
  }).catch(() => {});
}

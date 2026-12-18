import type { ElementHandle, JSHandle, Page } from 'playwright-core';

type Controls = JSHandle<Element[]>;
type Undo = () => Promise<void>;

/** Matches through open shadow roots, in one handle the passes below share. */
export async function findControls(page: Page, selector: string): Promise<Controls> {
  const all = (await page.$$(selector)) as ElementHandle<Element>[];
  return page.evaluateHandle((els): Element[] => els, all);
}

/**
 * One reachable element per distinct look. `scroll: false` keeps to the current
 * viewport, for passes that share the page with other extractors.
 */
export async function sampleInteractive(controls: Controls, options: { limit: number; scroll: boolean }): Promise<ElementHandle<Element>[]> {
  const picked = await controls.evaluateHandle((els, { limit, scroll }) => {
    const seen = new Set<string>();
    const out: Element[] = [];
    let probes = 0;
    for (const el of els) {
      if (out.length >= limit || probes >= 300) break;
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const s = getComputedStyle(el);
      const look = [el.tagName, s.color, s.backgroundColor, s.borderColor, s.borderRadius, s.fontSize].join('|');
      if (seen.has(look)) continue;
      probes++;
      let r = el.getBoundingClientRect();
      if (scroll && (r.top < 0 || r.bottom > window.innerHeight)) {
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        r = el.getBoundingClientRect();
      }
      const root = el.getRootNode() as Document | ShadowRoot;
      const hit = root.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      // Slotted text reports the shadow host; a slotted element reports itself.
      let n: Node | null = hit;
      while (n && n !== el) n = (n as Element).assignedSlot ?? n.parentNode;
      if (!hit || (!n && hit !== (root as ShadowRoot).host)) continue;
      seen.add(look);
      out.push(el);
    }
    return out;
  }, options);

  const handles = [...(await picked.getProperties()).values()].map(h => h.asElement());
  return handles.filter((h): h is ElementHandle<Element> => h !== null);
}

/** Records every scroll position above the controls. Returns the undo. */
export async function saveScroll(controls: Controls): Promise<Undo> {
  const saved = await controls.evaluateHandle((els) => {
    const at = new Map<Element, { left: number; top: number }>();
    const seen = new Set<Node>();
    for (const el of els) {
      for (let n: Node | null = el; n && !seen.has(n); n = n.parentNode ?? (n as ShadowRoot).host ?? null) {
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

/**
 * Hides fixed layers that cover the viewport centre, so the page under an open
 * dialog can be hovered. A layer holding most controls is the app itself and stays.
 * Returns the undo, which leaves alone any layer the page has since changed.
 */
export async function hideOverlays(controls: Controls): Promise<Undo> {
  const hidden = await controls.evaluateHandle((els) => {
    const out: Array<{ el: HTMLElement; value: string; priority: string }> = [];
    const within = (layer: Node, el: Node) => {
      let n: Node | null = el;
      while (n && n !== layer) n = n.parentNode ?? (n as ShadowRoot).host ?? null;
      return n !== null;
    };
    while (out.length < 5) {
      let layer: HTMLElement | null = null;
      const hit = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
      for (let n = hit as HTMLElement | null; n && n !== document.body; n = n.parentElement) {
        if (getComputedStyle(n).position === 'fixed') layer = n;
      }
      if (!layer) break;
      const found = layer;
      if (els.filter(e => within(found, e)).length > els.length / 2) break;
      out.push({ el: found, value: found.style.display, priority: found.style.getPropertyPriority('display') });
      found.style.setProperty('display', 'none', 'important');
    }
    return out;
  });
  return () => hidden.evaluate((list) => {
    for (const { el, value, priority } of list) {
      if (el.style.display !== 'none' || el.style.getPropertyPriority('display') !== 'important') continue;
      if (value) el.style.setProperty('display', value, priority);
      else el.style.removeProperty('display');
    }
  }).catch(() => {});
}

/** Resolves when the element's running CSS transitions end, or after `maxMs`. */
export async function transitionsSettled(el: ElementHandle<Element>, maxMs = 1000): Promise<void> {
  await el.evaluate((node, ms) => Promise.race([
    Promise.allSettled(node.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished)),
    new Promise(done => setTimeout(done, ms)),
  ]).then(() => undefined), maxMs).catch(() => {});
}

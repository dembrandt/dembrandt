import type { BrowserContext, Page } from 'playwright';
import { within } from './within.js';

/**
 * Runs in the page before its own scripts. A submit in a shadow root never reaches the window, and a
 * closed root can only be heard from the moment it is made. Nothing is refused until refuseSubmits runs.
 */
function hearShadowRoots(): void {
  const listen = (root: ShadowRoot | null): void => root?.addEventListener('submit', (event) => {
    (window as unknown as Record<symbol, ((event: Event) => void) | undefined>)[Symbol.for('dembrandt.refuseSubmit')]?.(event);
  }, true);
  const { attachShadow } = Element.prototype;
  const { attachInternals } = HTMLElement.prototype;
  Element.prototype.attachShadow = function (init) {
    const root = attachShadow.call(this, init);
    listen(root);
    return root;
  };
  // The only way to a closed root that came with the markup.
  HTMLElement.prototype.attachInternals = function () {
    const internals = attachInternals.call(this);
    listen(internals.shadowRoot);
    return internals;
  };
}

/** Before the first page loads. */
export async function watchShadowForms(page: Page): Promise<void> {
  await page.addInitScript(hearShadowRoots);
}

/** Runs in the page, so it must stay self-contained. Forms with method="dialog" only close a dialog and are let through. */
function refuseSubmits(): void {
  // A field named "getAttribute" shadows the method on its form.
  const read = (el: Element | null | undefined, name: string): string | null => el ? Element.prototype.getAttribute.call(el, name) : null;
  const closesDialog = (form: Element, button?: Element | null): boolean =>
    (read(button, 'formmethod') ?? read(form, 'method') ?? '').toLowerCase() === 'dialog';
  const refused = Symbol.for('dembrandt.refusedSubmits');
  const page = window as unknown as Record<symbol, number>;
  const count = (): void => { page[refused] = (page[refused] ?? 0) + 1; };
  const refuse = (event: Event): void => {
    if (!(event.target instanceof HTMLFormElement) || closesDialog(event.target, (event as SubmitEvent).submitter)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    count();
  };
  window.addEventListener('submit', refuse, true);
  // Chromium names the element behind a navigation, also from inside a closed root.
  (window as unknown as { navigation?: EventTarget }).navigation?.addEventListener('navigate', (event) => {
    const source = (event as unknown as { sourceElement?: Element & { form?: Element | null } }).sourceElement;
    if (!(source instanceof HTMLFormElement) && !(source?.form instanceof HTMLFormElement)) return;
    event.preventDefault();
    count();
  });
  // A submit inside a shadow root never reaches the window, but the click that causes it does.
  window.addEventListener('click', (event) => {
    for (const node of event.composedPath()) {
      if (node instanceof ShadowRoot) node.addEventListener('submit', refuse, true);
    }
  }, true);
  for (const name of ['submit', 'requestSubmit'] as const) {
    const send = HTMLFormElement.prototype[name] as (this: HTMLFormElement, button?: HTMLElement | null) => void;
    HTMLFormElement.prototype[name] = function (this: HTMLFormElement, button?: HTMLElement | null) {
      if (closesDialog(this, button)) send.call(this, button);
      else count();
    };
  }
  Object.defineProperty(window, Symbol.for('dembrandt.refuseSubmit'), { value: refuse, configurable: true });
}

/** Chromium only: stops the forms the page script above cannot see, such as one in a closed shadow root. */
async function refusePosts(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  cdp.on('Fetch.requestPaused', ({ requestId, request }) => {
    (request.method === 'GET'
      ? cdp.send('Fetch.continueRequest', { requestId })
      : cdp.send('Fetch.failRequest', { requestId, errorReason: 'Aborted' })).catch(() => {});
  });
  await cdp.send('Fetch.enable', { patterns: [{ resourceType: 'Document' }] });
}

const guarded = new WeakSet<BrowserContext>();

/** Our clicks open menus and close banners. They must not send a form on someone else's site, on this page or the next. */
export async function blockFormSubmits(page: Page): Promise<void> {
  const context = page.context();
  if (!guarded.has(context)) {
    guarded.add(context);
    await context.addInitScript(refuseSubmits);
    await within(2500, refusePosts(page)).catch(() => {});
  }
  await Promise.all(page.frames().map((frame) => within(2500, frame.evaluate(refuseSubmits)).catch(() => {})));
}

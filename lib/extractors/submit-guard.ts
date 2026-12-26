import type { BrowserContext, Page } from 'playwright';
import { within } from './within.js';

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

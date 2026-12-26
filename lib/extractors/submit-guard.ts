import type { BrowserContext, Page } from 'playwright';
import { within } from './within.js';

/** Runs in the page, so it must stay self-contained. Forms with method="dialog" only close a dialog and are let through. */
function refuseSubmits(): void {
  const closesDialog = (form: Element, button?: Element | null): boolean =>
    (button?.getAttribute('formmethod') ?? form.getAttribute('method') ?? '').toLowerCase() === 'dialog';
  const refused = Symbol.for('dembrandt.refusedSubmits');
  const page = window as unknown as Record<symbol, number>;
  const refuse = (event: Event): void => {
    if (closesDialog(event.target as Element, (event as SubmitEvent).submitter)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    page[refused] = (page[refused] ?? 0) + 1;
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
    };
  }
}

const guarded = new WeakSet<BrowserContext>();

/** Our clicks open menus and close banners. They must not send a form on someone else's site, on this page or the next. */
export async function blockFormSubmits(page: Page): Promise<void> {
  const context = page.context();
  if (!guarded.has(context)) {
    guarded.add(context);
    await context.addInitScript(refuseSubmits);
  }
  await Promise.all(page.frames().map((frame) => within(2500, frame.evaluate(refuseSubmits)).catch(() => {})));
}

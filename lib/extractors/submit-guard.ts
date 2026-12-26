import type { Page } from 'playwright';

/** Runs in the page, so it must stay self-contained. */
function refuseSubmits(): void {
  window.addEventListener('submit', (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  HTMLFormElement.prototype.submit = () => {};
}

/** Our clicks open menus and close banners. They must never send a form on someone else's site. */
export async function blockFormSubmits(page: Page): Promise<void> {
  await Promise.all(page.frames().map((frame) => Promise.race([
    frame.evaluate(refuseSubmits).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 2500)),
  ])));
}

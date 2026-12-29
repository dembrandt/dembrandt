import type { BrowserContext, Page } from 'playwright';
import { within } from './within.js';

/**
 * Runs in the page, before its own scripts, so it must stay self-contained. It hears every submit first, also in
 * closed shadow roots, and lets them all through until it is switched on. Forms with method="dialog" only close a dialog.
 */
function guardForms(active: boolean): void {
  type Guard = { on: boolean; refuse(event: Event): void; listen(): void };
  const key = Symbol.for('dembrandt.formGuard');
  const guardOf = (view: Window | null | undefined) => (view as unknown as Record<symbol, Guard | undefined> | null | undefined)?.[key];
  const install = (): Guard => {
    const { addEventListener } = EventTarget.prototype;
    const listen = (target: EventTarget, type: string, heard: (event: Event) => void) => { Reflect.apply(addEventListener, target, [type, heard, true]); };
    // The browser's own getter throws for anything but a form. It takes a form from another frame, and a page cannot fool it.
    const { get: formOnly } = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'noValidate')!;
    const isForm = (el: unknown): el is HTMLFormElement => { try { Reflect.apply(formOnly!, el, []); return true; } catch { return false; } };
    const read = (el: Element | null | undefined, name: string): string | null => el ? Element.prototype.getAttribute.call(el, name) : null;
    const closesDialog = (form: Element, button?: Element | null): boolean =>
      (read(button, 'formmethod') ?? read(form, 'method') ?? '').toLowerCase() === 'dialog';
    const refused = Symbol.for('dembrandt.refusedSubmits');
    const page = window as unknown as Record<symbol, number>;
    const count = (): void => { page[refused] = (page[refused] ?? 0) + 1; };
    const guard: Guard = {
      on: false,
      refuse(event) {
        if (!guard.on || !isForm(event.target) || closesDialog(event.target, (event as SubmitEvent).submitter)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        count();
      },
      // document.open() takes every listener off the window. One that is still there is not added twice.
      listen() {
        listen(window, 'submit', guard.refuse);
        listen(window, 'click', hearOpenRoots);
        const { navigation } = window as unknown as { navigation?: EventTarget };
        if (navigation) listen(navigation, 'navigate', refuseNavigation);
      },
    };
    // A submit inside a shadow root never reaches the window.
    const hear = (root: ShadowRoot | null): void => { if (root) listen(root, 'submit', (event) => guardOf(root.ownerDocument.defaultView)?.refuse(event)); };
    const hearOpenRoots = (event: Event): void => {
      if (guard.on) for (const node of event.composedPath()) if (node instanceof ShadowRoot) hear(node);
    };
    /** A script can open an address with the fields in it, and no form is involved. We type nothing, so they are empty or as the page filled them. */
    const carriesFields = (address: string): boolean => {
      const { search, searchParams } = new URL(address, location.href);
      if (search === location.search) return false;
      const filled = [...document.querySelectorAll<HTMLInputElement>('textarea, input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="tel"], input[type="url"], input[type="number"]')]
        .map((field) => field.value).filter((value) => value.length > 2);
      return /[?&][^=&]+=(&|$)/.test(search) || [...searchParams.values()].some((value) => filled.includes(value));
    };
    window.open = new Proxy(window.open, {
      apply(original, view, args) {
        if (!guard.on) return Reflect.apply(original, view, args);
        let refuses = false;
        try { refuses = Boolean(args[0]) && carriesFields(String(args[0])); } catch {}
        if (refuses) count();
        return !refuses && /^_(self|top|parent)$/i.test(String(args[1])) ? Reflect.apply(original, view, args) : null;
      },
    });
    // A proxy keeps the name, the arguments and the errors of the original.
    Element.prototype.attachShadow = new Proxy(Element.prototype.attachShadow, {
      apply(original, host, args) {
        const root = Reflect.apply(original, host, args) as ShadowRoot;
        hear(root);
        return root;
      },
    });
    // The only way to a closed root that came with the markup.
    HTMLElement.prototype.attachInternals = new Proxy(HTMLElement.prototype.attachInternals, {
      apply(original, host, args) {
        const internals = Reflect.apply(original, host, args) as ElementInternals;
        hear(internals.shadowRoot);
        return internals;
      },
    });
    for (const name of ['submit', 'requestSubmit'] as const) {
      HTMLFormElement.prototype[name] = new Proxy(HTMLFormElement.prototype[name], {
        apply(original, form, args) {
          if (guard.on && isForm(form) && !closesDialog(form, args[0] as Element | null | undefined)) count();
          else Reflect.apply(original, form, args);
        },
      });
    }
    // open() takes the listeners off, and write() opens a document that has loaded. An empty write does that before any script in the text runs.
    const { write } = Document.prototype;
    const nothing = (window as unknown as { trustedTypes?: { emptyHTML: string } }).trustedTypes?.emptyHTML ?? '';
    for (const name of ['open', 'write', 'writeln'] as const) {
      Document.prototype[name] = new Proxy(Document.prototype[name] as (...args: string[]) => unknown, {
        apply(original, doc, args) {
          if (name !== 'open' && guard.on) {
            Reflect.apply(write, doc, [nothing]);
            guardOf((doc as Document).defaultView)?.listen();
          }
          const result = Reflect.apply(original, doc, args);
          guardOf((doc as Document).defaultView)?.listen();
          return result;
        },
      }) as never;
    }
    // The browser names the element behind a navigation, also from inside a closed root.
    const refuseNavigation = (event: Event): void => {
      if (!guard.on) return;
      const { sourceElement: source, destination, navigationType } = event as unknown as { sourceElement?: { form?: unknown }; destination: { url: string; sameDocument: boolean }; navigationType: string };
      const loads = !destination.sameDocument && navigationType !== 'reload' && navigationType !== 'traverse';
      if (!isForm(source) && !isForm(source?.form) && !(loads && carriesFields(destination.url))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      count();
    };
    return guard;
  };
  let guard = guardOf(window);
  if (!guard) Object.defineProperty(window, key, { value: guard = install() });
  if (active) guard.on = true;
  guard.listen();
}

/** Before the first page loads, so that no script of the page can come first. */
export async function watchForms(page: Page): Promise<void> {
  await page.addInitScript(guardForms, false);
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
    await context.addInitScript(guardForms, true);
    await within(2500, refusePosts(page)).catch(() => {});
  }
  await Promise.all(page.frames().map((frame) => within(2500, frame.evaluate(guardForms, true)).catch(() => {})));
}

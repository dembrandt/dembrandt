import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { findControls, hideOverlays, sampleInteractive, saveScroll, transitionsSettled } from '../lib/extractors/interactive-sample.js';
import { extractMotion } from '../lib/extractors/breakpoints.js';

const NAV = Array.from({ length: 25 }, (_, i) => `<a href="#">Nav ${i}</a>`).join(' ');
const cta = (id: string, color: string) => `<button id="${id}" class="cta" style="color:${color}">Go</button>`;
const FIXTURE = `<style>
  html { scroll-behavior: smooth }
  .menu { position: absolute; top: 60px; opacity: 0 } .menu a { color: red }
  .wrap { position: relative; width: 200px } .cover { position: absolute; inset: 0 }
  .cta { background: rgb(0, 0, 0); transition: background-color .4s } .cta:hover { background: rgb(0, 56, 223) }
</style><nav>${NAV}</nav><div class="menu"><a id="closed" href="#">Closed</a></div>
<div class="wrap">${cta('covered', 'lime')}<div class="cover"></div></div>
${cta('near', 'white')}<div style="height:3000px"></div>${cta('far', 'yellow')}<div id="host"></div>
<script>document.getElementById('host').attachShadow({ mode: 'open' }).innerHTML =
  '<button id="shadow" style="color:blue">Shadow</button>'</script>`;

let browser: Browser;
let page: Page;
before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await page.setContent(FIXTURE);
});
after(async () => { await browser?.close(); });

const ids = async (scroll: boolean) => Promise.all(
  (await sampleInteractive(await findControls(page, 'a, button'), { limit: 20, scroll })).map(h => h.evaluate(e => e.id || 'nav')));

test('a long nav takes one slot, and closed or covered elements take none', async () => {
  const restore = await saveScroll(await findControls(page, 'a, button'));
  assert.deepEqual(await ids(true), ['nav', 'near', 'far', 'shadow']);
  await restore();
  assert.equal(await page.evaluate(() => window.scrollY), 0);
});

test('without scroll the sample stays in the viewport', async () => {
  assert.deepEqual(await ids(false), ['nav', 'near']);
});

test('the hover colour is read after its transition ends', async () => {
  const el = (await page.$('#near'))!;
  await el.hover();
  await page.waitForTimeout(50);
  await transitionsSettled(el);
  assert.equal(await el.evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(0, 56, 223)');
  await page.mouse.move(0, 0);
  await transitionsSettled(el);
});

test('motion reports the final hover colour of a button behind a long nav', async () => {
  const { interactiveDeltas } = await extractMotion(page);
  assert.equal(interactiveDeltas.find(d => d.text === 'Go')?.delta.background?.to, 'rgb(0, 56, 223)');
});

const CSP = `<meta http-equiv="Content-Security-Policy" content="style-src 'nonce-x'">`;
const withTab = async (html: string, run: (tab: Page) => Promise<void>) => {
  const tab = await browser.newPage();
  try { await tab.setContent(html); await run(tab); } finally { await tab.close(); }
};
const count = async (tab: Page, selector: string) =>
  (await sampleInteractive(await findControls(tab, selector), { limit: 5, scroll: true })).length;
const display = (tab: Page) => tab.evaluate(() => getComputedStyle(document.getElementById('layer')!).display);
const LINKS = '<a href="#">One</a> <a href="#">Two</a> <a href="#">Three</a>';
const LAYER = `<style nonce="x">#layer { position: fixed; inset: 0 }</style><div id="layer"><button>Close</button></div>`;

test('an open dialog is hidden for the sample and put back, under a strict CSP too', () =>
  withTab(CSP + LINKS + LAYER, async (tab) => {
    await tab.evaluate(() => { document.getElementById('layer')!.style.display = 'flex'; });
    assert.equal(await count(tab, 'a'), 0);
    const restore = await hideOverlays(await findControls(tab, 'a, button'));
    assert.equal(await count(tab, 'a'), 1);
    await restore();
    assert.equal(await display(tab), 'flex');
  }));

test('a backdrop the page closed meanwhile stays closed', () =>
  withTab(LINKS + LAYER, async (tab) => {
    await tab.evaluate(() => { document.getElementById('layer')!.style.display = 'block'; });
    const restore = await hideOverlays(await findControls(tab, 'a, button'));
    await tab.evaluate(() => { document.getElementById('layer')!.style.display = 'none'; });
    await restore();
    assert.equal(await display(tab), 'none');
  }));

test('a fixed layer that holds the app stays, in a shadow root too', () =>
  withTab('<div id="layer" style="position:fixed;inset:0"></div>', async (tab) => {
    await tab.evaluate(() => {
      document.getElementById('layer')!.attachShadow({ mode: 'open' }).innerHTML = '<a href="#">One</a><button>Two</button>';
    });
    await hideOverlays(await findControls(tab, 'a, button'));
    assert.equal(await display(tab), 'block');
  }));

test('a control labelled through a slot is sampled', () =>
  withTab('<x-a>Text</x-a><x-b><span>Span</span></x-b>', async (tab) => {
    await tab.evaluate(() => {
      for (const [tag, color] of [['x-a', 'red'], ['x-b', 'blue']]) {
        document.querySelector(tag)!.attachShadow({ mode: 'open' }).innerHTML = `<button style="color:${color}"><slot></slot></button>`;
      }
    });
    assert.equal(await count(tab, 'button'), 2);
  }));

test('an inner scroll container returns to where it was', () =>
  withTab(`<main style="height:300px;overflow:auto">${LINKS}<div style="height:2000px"></div><button>Far</button></main>`, async (tab) => {
    const controls = await findControls(tab, 'a, button');
    const top = () => tab.evaluate(() => document.querySelector('main')!.scrollTop);
    const restore = await saveScroll(controls);
    await sampleInteractive(controls, { limit: 5, scroll: true });
    assert.notEqual(await top(), 0);
    await restore();
    assert.equal(await top(), 0);
  }));

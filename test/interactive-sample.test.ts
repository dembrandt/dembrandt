import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser, type Page } from 'playwright';
import { findControls, pointerAway, sampleInteractive, saveScroll, transitionsSettled, uncover } from '../lib/extractors/interactive-sample.js';
import { extractMotion } from '../lib/extractors/breakpoints.js';
import { extractBranding } from '../lib/extractors/index.js';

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

test('equal looks with another class or parent share the slots that are left', () =>
  withTab('<header><a href="#">Logo</a></header><nav><a href="#">One</a><a href="#">Two</a></nav><button class="a">A</button><button class="b">B</button><button class="b">C</button>', async (tab) => {
    const names = async (limit: number) => Promise.all(
      (await sampleInteractive(await findControls(tab, 'a, button'), { limit, scroll: false })).map(h => h.textContent()));
    assert.deepEqual(await names(20), ['Logo', 'A', 'One', 'B']);
    assert.deepEqual(await names(2), ['Logo', 'A']);
  }));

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

test('a slow transition costs no wait and gives its end colour', () =>
  withTab('<style>button{transition:background-color 5s 1s}button:hover{background:rgb(0, 56, 223)}</style><button>Go</button>', async (tab) => {
    const el = (await tab.$('button'))!;
    await el.hover();
    const start = performance.now();
    await transitionsSettled(el);
    assert.equal(await el.evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(0, 56, 223)');
    assert.ok(performance.now() - start < 500);
  }));

test('a colour inherited from a parent in transition is read at its end', () =>
  withTab('<style>li,li a{transition:color 5s}li{color:rgb(1, 1, 1)}li:hover{color:rgb(250, 250, 250)}a{color:inherit}</style><ul><li><a href="#">Go</a></li></ul>', async (tab) => {
    const el = (await tab.$('a'))!;
    await el.hover();
    await transitionsSettled(el);
    assert.equal(await el.evaluate(e => getComputedStyle(e).color), 'rgb(250, 250, 250)');
  }));

test('the resting state is read with the pointer off the element, even in the corner', () =>
  withTab('<style>body{margin:0}button{transition:background-color .2s;background:rgb(1, 1, 1)}button:hover{background:rgb(2, 200, 2)}</style><button>Go</button>', async (tab) => {
    const el = (await tab.$('button'))!;
    await tab.mouse.move(1, 1);
    await tab.waitForTimeout(300);
    await pointerAway(tab, el);
    assert.equal(await el.evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(1, 1, 1)');
  }));

test('moving the pointer away does not leave the page', () =>
  withTab('<style>body{margin:0}</style><button>Go</button>', async (tab) => {
    await tab.evaluate(() => document.documentElement.addEventListener('mouseleave', () => { document.title = 'left'; }));
    await tab.hover('button');
    await pointerAway(tab, (await tab.$('button'))!);
    assert.equal(await tab.title(), '');
  }));

test('a disabled, faded or label-covered control does not hide one that works', () =>
  withTab(`<button disabled>Prev</button><button id="next">Next</button><a href="#" style="opacity:.4">Old</a><a id="new" href="#">New</a>
    <div style="position:relative;width:200px"><input id="i" style="width:200px;height:40px"><label for="i" style="position:absolute;inset:0">Name</label></div>`, async (tab) => {
    const found = await sampleInteractive(await findControls(tab, 'a, button, input'), { limit: 9, scroll: true });
    assert.deepEqual(await Promise.all(found.map(h => h.evaluate(e => e.id))), ['next', '', 'new', 'i']);
  }));

test('a custom element with its own labels property does not end the pass', () =>
  withTab('<x-date tabindex="0">Date</x-date><button>Go</button>', async (tab) => {
    await tab.evaluate(() => { Object.assign(document.querySelector('x-date')!, { labels: { next: 'Next' } }); });
    assert.equal(await count(tab, 'button, [tabindex]'), 2);
  }));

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

const styled = (tab: Page, value: string) => tab.evaluate(v => { document.getElementById('layer')!.style.display = v; }, value);

test('an open dialog is lifted for one hover and put back, under a strict CSP too', () =>
  withTab(CSP + LINKS + LAYER, async (tab) => {
    await styled(tab, 'flex');
    const [link] = await sampleInteractive(await findControls(tab, 'a'), { limit: 5, scroll: true });
    assert.equal(await display(tab), 'flex');
    const restore = await uncover(link!);
    assert.equal(await display(tab), 'none');
    await restore();
    assert.equal(await display(tab), 'flex');
  }));

test('a backdrop the page closed meanwhile stays closed', () =>
  withTab(LINKS + LAYER, async (tab) => {
    await styled(tab, 'block');
    const restore = await uncover((await tab.$('a'))!);
    await styled(tab, 'none');
    await restore();
    assert.equal(await display(tab), 'none');
  }));

test('a backdrop inside a shadow root is lifted', () =>
  withTab(`${LINKS}<x-c></x-c>`, async (tab) => {
    await tab.evaluate(() => {
      document.querySelector('x-c')!.attachShadow({ mode: 'open' }).innerHTML = '<div style="position:fixed;inset:0"></div>';
    });
    assert.equal(await count(tab, 'a'), 1);
  }));

test('a control labelled through a slot is sampled, through nested hosts too', () =>
  withTab('<x-a>Text</x-a><x-b><span>Span</span></x-b><x-n>Nested</x-n>', async (tab) => {
    await tab.evaluate(() => {
      for (const [tag, color] of [['x-a', 'red'], ['x-b', 'blue']]) {
        document.querySelector(tag)!.attachShadow({ mode: 'open' }).innerHTML = `<button style="color:${color}"><slot></slot></button>`;
      }
      document.querySelector('x-n')!.attachShadow({ mode: 'open' }).innerHTML = '<x-i><slot></slot></x-i>';
      document.querySelector('x-n')!.shadowRoot!.querySelector('x-i')!.attachShadow({ mode: 'open' }).innerHTML = '<button style="color:lime"><slot></slot></button>';
    });
    assert.equal(await count(tab, 'button'), 3);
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

test('a large unreachable menu does not use up the sample', () =>
  withTab(`<div style="height:0;overflow:hidden">${'<a href="#">Closed</a> '.repeat(400)}</div><a href="#">Open</a> <button>Go</button>`, async (tab) => {
    assert.equal(await count(tab, 'a, button'), 2);
  }));

test('a scroll container around a slot returns to where it was', () =>
  withTab(`<x-s>${LINKS}<div style="height:2000px"></div><button>Far</button></x-s>`, async (tab) => {
    await tab.evaluate(() => {
      document.querySelector('x-s')!.attachShadow({ mode: 'open' }).innerHTML = '<div style="height:300px;overflow:auto"><slot></slot></div>';
    });
    const controls = await findControls(tab, 'a, button');
    const top = () => tab.evaluate(() => document.querySelector('x-s')!.shadowRoot!.querySelector('div')!.scrollTop);
    const restore = await saveScroll(controls);
    await sampleInteractive(controls, { limit: 5, scroll: true });
    assert.notEqual(await top(), 0);
    await restore();
    assert.equal(await top(), 0);
  }));

const TEXT = `<p>${'Lorem ipsum dolor sit amet. '.repeat(20)}</p>`;
const RUNS: Record<string, { html: string; fills: string[]; absent?: string }> = {
  'nav links that look like the logo before them': {
    fills: ['#0a9040'],
    html: `<style>a{color:#111}nav a:hover{background:#0a9040;color:#fff}</style><header><a href="#"><svg width="40" height="20"></svg></a><nav><a href="#">One</a> <a href="#">Two</a></nav></header>${TEXT}`,
  },
  'nothing for a button that only scrolling recolours': {
    fills: [], absent: '#c00000',
    html: `<style>.in{background:#c00000}</style>${TEXT}<div style="height:3000px"></div><button id="c">Go</button><script>new IntersectionObserver(([e])=>{e.target.classList.toggle('in',e.isIntersecting)}).observe(document.getElementById('c'))</script>`,
  },
  'a menu opened from a fixed header': {
    fills: ['#d01010', '#0a9040'],
    html: `<style>header{position:fixed;top:0;left:0;right:0;height:60px}.m{display:none;position:absolute;top:60px;left:0;right:0;height:600px;background:#fff}
      #a:hover~.m,.m:hover{display:block}#b:hover{background:#d01010}#c:hover{background:#0a9040}</style>
      <header><button id="a">A</button><button id="b" style="color:red">B</button><button id="c" style="color:blue">C</button><div class="m">menu</div></header>
      <main style="padding-top:700px">${TEXT}${'<a href="#">L</a> '.repeat(10)}</main>`,
  },
  'a page inside a fixed wrapper': {
    fills: ['#e08000'],
    html: `<style>#cta:hover{background:#e08000}</style><header style="position:relative;z-index:2">${'<a href="#">Nav</a> '.repeat(25)}</header>
      <div style="position:fixed;inset:0;overflow:auto;padding-top:100px"><button id="cta">CTA</button><div style="height:700px">${TEXT}</div></div>`,
  },
  'a carousel, off to the side': {
    fills: ['#0a9040'],
    html: `<style>#c:hover{background:#0a9040}</style>${TEXT}<div style="width:400px;overflow:auto;white-space:nowrap"><div style="display:inline-block;width:1500px">x</div><button id="c">Go</button></div>`,
  },
  'an inner scroll area, below its fold': {
    fills: ['#0a9040'],
    html: `<style>#c:hover{background:#0a9040}</style>${TEXT}<div style="height:150px;overflow:auto"><div style="height:400px">x</div><button id="c">Go</button></div>`,
  },
  'a link wrapped over two lines': {
    fills: ['#0a9040'],
    html: `<style>#c:hover{background:#0a9040}</style>${TEXT}<div style="width:200px;font:16px monospace">aaaaaaaaaaaaaaa <a id="c" href="#">bbbb cccc</a> dddd</div>`,
  },
  'a page under a dialog': {
    fills: ['#0a9040'],
    html: `<style>#c:hover{background:#0a9040}</style>${TEXT}<button id="c">Go</button><div style="position:fixed;inset:0;background:#0008"><button>Close</button></div>`,
  },
};
test('a full run finds the hover fills on', { concurrency: true, timeout: 120_000 }, async (t) => {
  await Promise.all(Object.entries(RUNS).map(([name, { html, fills, absent }]) => t.test(name, async () => {
    const server = createServer((_, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<!doctype html><title>t</title>${html}`); });
    await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok));
    const spinner = { text: '', start() { return this; }, stop() { return this; }, succeed() { return this; }, fail() { return this; }, warn() { return this; }, info() { return this; } };
    try {
      const { colors } = await extractBranding(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, spinner, browser, { navigationTimeout: 60000 });
      const found = colors.palette.filter(c => c.sources?.includes('hover/focus')).map(c => c.normalized);
      for (const fill of fills) assert.ok(found.includes(fill), `${fill} missing from ${found}`);
      assert.ok(!colors.palette.some(c => c.normalized === absent), `${absent} is in the palette`);
    } finally { server.closeAllConnections(); server.close(); }
  })));
});

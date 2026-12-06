import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { readDom, type DomNode } from '../lib/dom/read.js';
import { toDomYaml } from '../lib/dom/snapshot.js';

let browser: Browser;
let page: Page;
before(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
after(async () => { await browser?.close(); });

const snapshot = async (html: string) => {
  await page.setContent(html);
  return toDomYaml(await page.evaluate(readDom));
};

test('a long select is one line: how many options, which is chosen, the first five', async () => {
  const options = Array.from({ length: 80 }, (_, i) => `<option${i === 12 ? ' selected' : ''}>Country ${i}</option>`).join('');
  const yaml = await snapshot(`<label>Country <select>${options}</select></label>`);
  assert.match(yaml, /- select options=80 selected=Country 12 first=Country 0 \| Country 1 \| Country 2 \| Country 3 \| Country 4 \| …\n/);
  assert.doesNotMatch(yaml, /Country 79/);
});

test('a closed menu and a 1x1 screen-reader heading are left out', async () => {
  const yaml = await snapshot(`<nav><a href="/a">Docs</a><div style="display:none"><a href="/b">Hidden</a></div></nav>
    <h2 style="position:absolute;width:1px;height:1px;overflow:hidden">Site links</h2>`);
  assert.match(yaml, /a href=\/a: Docs/);
  assert.doesNotMatch(yaml, /Hidden|Site links/);
});

test('content under display: contents, a 0x0 positioned wrapper and an open shadow root is kept', async () => {
  const yaml = await snapshot(`<main><astro-island style="display:contents"><h2>Pricing</h2><a href="/x">Buy</a></astro-island>
    <div style="position:relative;width:0;height:0"><p style="position:absolute;width:200px">Floating text</p></div>
    <my-el><span slot="note">Slotted</span></my-el><hr></main>
    <script>customElements.define('my-el', class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: 'open' }).innerHTML = '<p>Shadow text</p><slot name="note"></slot>'; } });</script>`);
  for (const text of ['h2: Pricing', 'a href=/x: Buy', 'Floating text', 'Shadow text', 'Slotted', '- hr']) assert.ok(yaml.includes(text), text);
});

test('a page of many thousand elements is read up to a cap', async () => {
  await page.setContent(`<ul>${Array.from({ length: 8000 }, (_, i) => `<li><a href="/${i}">Item ${i}</a></li>`).join('')}</ul>`);
  const { root } = await page.evaluate(readDom);
  const count = (n: DomNode | string): number => (typeof n === 'string' ? 0 : 1 + n.k.reduce((sum, c) => sum + count(c), 0));
  assert.ok(root && count(root) <= 6000 && count(root) > 5000, String(root && count(root)));
});

test('a link wrapping a whole card says so; a card with only an inner link does not', async () => {
  const yaml = await snapshot(`<a href="/card"><img src="/c.png" width="200" height="100"><h3>Card</h3><p>Body</p></a>
    <div><h3>Help</h3><span>Text</span><a href="/more">More</a></div><button><h4>Plan</h4></button>`);
  assert.match(yaml, /- a href=\/card click=card:/);
  assert.match(yaml, /- button click=card:/);
  assert.match(yaml, /- a href=\/more: More/);
});

test('aside, article, form and figure around a single block are kept', async () => {
  const yaml = await snapshot(['aside', 'article', 'form', 'figure'].map((t) => `<${t}><div><p>${t} text</p><p>more</p></div></${t}>`).join(''));
  for (const t of ['aside', 'article', 'form', 'figure']) assert.match(yaml, new RegExp(`- ${t}:`), t);
});

test('an icon button named only by its title keeps that name', async () => {
  const yaml = await snapshot('<button title="More tools"><svg width="20" height="20"></svg></button><button aria-label="Undo" title="Undo (Ctrl+Z)"><svg width="20" height="20"></svg></button>');
  assert.match(yaml, /- button aria=More tools/);
  assert.match(yaml, /- button aria=Undo\b/);
  assert.doesNotMatch(yaml, /Ctrl\+Z/);
});

test('the head gives what shapes the page: meta viewport, colour schemes, canonical, languages and schema types', async () => {
  const yaml = await snapshot(`<head><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark">
    <link rel="canonical" href="https://example.test/"><link rel="alternate" hreflang="fi" href="/fi"><link rel="alternate" hreflang="sv" href="/sv"><link rel="alternate" hreflang="fi" href="/fi2">
    <script type="application/ld+json">{"@graph":[{"@type":"Organization"},{"@type":["WebSite","Thing"]}]}</script><script type="application/ld+json">{broken</script></head><body><p>x</p></body>`);
  assert.match(yaml, /\n {2}metaViewport: width=device-width, initial-scale=1\n {2}colorScheme: light dark\n {2}canonical: https:\/\/example.test\/\n {2}languages: fi, sv\n {2}schema: Organization, WebSite, Thing\n/);
});

test('a space between letter spans survives the read', async () => {
  const yaml = await snapshot('<h2>' + [...'Hi you'].map((c) => `<span>${c}</span>`).join('') + '</h2>');
  assert.match(yaml, /- h2: Hi you\n/);
});

test('an empty aria-label gives way to the title', async () => {
  assert.match(await snapshot('<button aria-label="" title="More tools"><svg width="20" height="20"></svg></button>'), /- button aria=More tools/);
});

test('a labelled icon span of one space stays without a blank text', async () => {
  const yaml = await snapshot('<p>Rated <span role="img" aria-label="star" style="display:inline-block;width:10px;height:10px;background:red"> </span></p>');
  assert.match(yaml, /- span aria=star role=img\n/);
});

test('an empty hreflang is not a language', async () => {
  assert.match(await snapshot('<head><link rel="alternate" hreflang="" href="/x"><link rel="alternate" hreflang="en" href="/en"></head><body><p>x</p></body>'), /\n {2}languages: en\n/);
});

import { test, before, after } from 'node:test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { extractBranding } from '../lib/extractors/index.js';
import { extractSections } from '../lib/extractors/sections.js';
import { extractControls } from '../lib/extractors/controls.js';
import { extractButtonStyles } from '../lib/extractors/components.js';
import { measureComponentStates } from '../lib/extractors/component-states.js';
import { generateDesignMd } from '../lib/formatters/markdown.js';

let browser: Browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

const icon = '<svg width="20" height="20"><rect width="20" height="20"/></svg>';
const band = (color: string, inner: string) => `<div style="background:${color};padding:96px 0"><div style="width:1000px;margin:auto">${inner}</div></div>`;
const grid = ['One', 'Two'].map((t) => `<div style="height:150px"><h3>${t}</h3><p>Some words</p></div>`).join('');
const PAGE = `<!doctype html><style>
  body{margin:0;font:16px Arial;color:#222} h1,h2,h3,p{margin:0} h1{font-size:48px} h2{font-size:32px}
  [role=tab]{all:unset;display:inline-block;padding:8px 16px;color:#666;margin-right:8px} [role=tab][aria-selected=true]{color:#000;border-bottom:2px solid #0055ff} [role=tab]:hover{color:#0055ff}
  .round{width:40px;height:40px;border:0;border-radius:20px;background:#eee;padding:10px} .round:hover{background:#ccc}
  details{border-bottom:1px solid #dddddd} summary{padding:16px 0;font-weight:600}
</style><header style="height:64px"><a href="/">Home</a><button class="round" aria-label="Search">${icon}</button></header><main><div>
${band('#ffffff', '<h1>Main thing</h1><p>Intro</p>')}
${band('#f4f4f4', `<h2>Features</h2><div>${grid}</div>`)}
${band('#101820', `<div role="tablist"><button role="tab" aria-selected="true">First</button><button role="tab" aria-selected="false">Second</button><button role="tab" aria-selected="false">Third</button></div><h2>Tabs</h2>`)}
${band('#f4f4f4', `<h2>Questions</h2><details><summary>How long?</summary>A</details><details><summary>How much?</summary>B</details>`)}
</div></main><button class="round" aria-label="Chat">${icon}</button><button class="round">${icon} Words</button><button class="dot" style="width:16px;height:16px" aria-label="Slide 1"></button><footer><p>End</p></footer>`;

async function measured(html: string) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.setContent(html);
  const sections = await extractSections(page), controls = await extractControls(page);
  await measureComponentStates(page, { buttons: [], inputs: {}, links: [], badges: {}, ...controls });
  await page.close();
  return { sections, ...controls };
}

test('bands after main are read when main holds only the hero', { timeout: 60_000 }, async () => {
  const { sections } = await measured(`<style>body,h1,h2,p{margin:0}</style><nav style="height:64px"><a href="/">Home</a></nav><main style="height:900px"><h1>Hero</h1><p>Intro</p></main>
    <section style="height:400px"><h2>Features</h2></section><section style="height:400px"><h2>Questions</h2></section><footer><h2>Footer</h2></footer>`);
  assert.deepEqual(sections.map((s) => [s.text, s.hero]), [['Hero', true], ['Features', false], ['Questions', false]]);
});

test('a list found in main stays as it is, whatever headings lie outside it', { timeout: 60_000 }, async () => {
  const bands = (tag: string) => ['A', 'B', 'C'].map((t) => `<section style="height:400px"><${tag}>${t}</${tag}></section>`).join('');
  for (const page of [
    `<h2 style="position:absolute;width:1px;height:1px;overflow:hidden">Site menu</h2><main>${bands('h3')}</main>`,
    `<header><h1>Brand</h1></header><main>${bands('h3')}</main>`,
    `<main>${bands('h3')}</main><div style="height:400px"><h2>Newsletter</h2></div>`,
    `<div><h2>Projects</h2></div><main style="position:absolute;top:0;left:0;right:0">${bands('h2')}</main>`,
    `<div style="height:400px"><h2>We use cookies</h2></div><main>${bands('h2')}</main>`,
  ]) assert.deepEqual((await measured(`<style>body{margin:0}</style>${page}`)).sections.map((s) => s.text), ['A', 'B', 'C'], page);
});

test('the page is read as its bands, and a heading keeps the grid below it', { timeout: 60_000 }, async () => {
  const { sections } = await measured(PAGE);
  assert.deepEqual(sections.map((s) => [s.text, s.hero, s.backgroundColor]), [
    ['Main thing', true, 'rgb(255, 255, 255)'], ['Features', false, 'rgb(244, 244, 244)'], ['Tabs', false, 'rgb(16, 24, 32)'], ['Questions', false, 'rgb(244, 244, 244)'],
  ]);
  assert.deepEqual([sections[1].space?.top, sections[1].box.width, sections[1].heading?.fontSize], [96, 1280, '32px']);
  assert.ok(sections[1].space!.bottom >= 96 && sections[1].content!.width <= 1000);
});

test('content that has not faded in yet and words in a positioned box still have their place', { timeout: 60_000 }, async () => {
  const { sections } = await measured(`<style>h2,p{margin:0}</style><main>${band('#fff', '<h2 style="opacity:0">Late</h2>')}<div style="position:relative;height:500px"><h2>Two</h2><p style="position:absolute;bottom:50px;height:20px">Low words</p></div>${band('#eee', '')}</main>`);
  assert.deepEqual(sections.map((s) => [s.text, s.space?.bottom, s.content === null]), [['Late', 96, false], ['Two', 50, false], ['', undefined, true]]);
});

test('a tall section keeps its own box, heading and fill', { timeout: 60_000 }, async () => {
  const tall = (fill: string) => `<section style="padding:96px 0;background:${fill}"><div style="width:1100px;margin:auto"><h2>Features</h2><p>Text</p><div style="height:624px"><h3>Card 0</h3></div></div></section>`;
  const { sections } = await measured(`<style>body,h2,h3,p{margin:0}</style><main>${tall('#eee')}${tall('linear-gradient(#123456, #654321)')}</main>`);
  assert.deepEqual(sections.map((s) => [s.text, s.box.width, s.space?.top]), [['Features', 1280, 96], ['Features', 1280, 96]]);
  assert.match(sections[1].backgroundImage ?? '', /^linear-gradient/);
});

test('a photo behind the hero is its fill, and a faint layer is not', { timeout: 60_000 }, async () => {
  const layer = (tag: string, style: string) => `<${tag} style="position:absolute;inset:0;width:100%;height:100%;${style}"></${tag}>`;
  const { sections } = await measured(`<style>body{margin:0}section{position:relative;height:600px}</style><header><h1>Logo</h1></header><main><section>${layer('canvas', '')}<h1 style="position:relative">Photo</h1></section><section style="background:#103050">${layer('div', 'background:rgba(0,0,0,.05)')}<h2>Faint</h2></section></main>`);
  assert.deepEqual(sections.map((s) => [s.hero, s.backgroundColor, s.backgroundImage]), [[true, null, 'image'], [false, 'rgb(16, 48, 80)', undefined]]);
});

test('a notice beside the page does not hide its sections', { timeout: 60_000 }, async () => {
  const { sections } = await measured(`<style>body{position:fixed;width:100%}</style><div style="position:fixed;bottom:0"><h2>Cookies</h2></div><div>${band('#fff', '<h2>One</h2>')}${band('#eee', '<h2>Two</h2>')}</div><footer style="height:200px"><h2>Company</h2></footer>`);
  assert.deepEqual(sections.map((s) => s.text), ['One', 'Two']);
});

test('a heading beside the sections does not hide them', { timeout: 60_000 }, async () => {
  const two = `<div>${band('#fff', '<h2>One</h2>')}${band('#eee', '<h2>Two</h2>')}</div>`;
  for (const page of [`<main><h1 style="position:absolute;width:1px;height:1px;overflow:hidden">Company</h1>${two}</main>`, `<main><div style="height:80px"><h1>Pricing</h1></div>${two}</main>`,
    `<header style="height:64px"><h1>Logo</h1></header>${two}`, `<main>${two}<div style="height:90px"><h2>Newsletter</h2></div></main>`, `<div style="position:fixed;inset:0;overflow:auto"><main>${two}</main></div>`]) {
    assert.deepEqual((await measured(page)).sections.map((s) => s.text), ['One', 'Two'], page.slice(0, 60));
  }
});

test('a picture stays the fill under a veil or beside the words in one cell', { timeout: 60_000 }, async () => {
  const layer = (style: string) => `<div style="position:absolute;inset:0;${style}"></div>`, over = (inner: string, style = '') => `<section style="position:relative;height:600px;${style}">${inner}<h2 style="position:relative">Words</h2></section>`;
  const photo = '<canvas style="position:absolute;inset:0;width:100%;height:100%"></canvas>';
  const { sections } = await measured(`<style>body{margin:0}</style><main>${over(photo + layer('background:rgba(0,0,0,.6)'))}${over(photo + layer('background:#000;opacity:.4'))}${over(layer('background:#000;opacity:.05'), 'background:#103050')}
    <section style="display:grid;height:600px"><canvas style="grid-area:1/1;width:100%;height:600px"></canvas><h2 style="grid-area:1/1">Stacked</h2></section></main>`);
  assert.deepEqual(sections.map((s) => s.backgroundImage ?? s.backgroundColor), ['image', 'image', 'rgb(16, 48, 80)', 'image']);
});

test('two accordion looks stay two', { timeout: 60_000 }, async () => {
  const row = (style: string) => `<details><summary style="${style}">Question</summary>A</details>`;
  const { accordions } = await measured(`${row('')}${row('')}${row('background:#103050')}${row('background:#103050')}`);
  assert.deepEqual(accordions.map((a) => a.count), [2, 2]);
});

test('a form field named children does not hide the sections', { timeout: 60_000 }, async () => {
  const { sections } = await measured(`<main>${band('#fff', '<h2>One</h2>')}<form style="height:300px"><h2>Two</h2><input name="children"></form></main>`);
  assert.deepEqual(sections.map((s) => s.text), ['One', 'Two']);
});

test('a page that answers with something else is refused', { timeout: 60_000 }, async () => {
  const page = await browser.newPage();
  await page.setContent(`${PAGE}<script>Array.prototype.slice = () => [null]</script>`);
  await assert.rejects(extractSections(page));
  await page.close();
});

test('an open accordion row that looks different still belongs to the list', { timeout: 60_000 }, async () => {
  const { accordions } = await measured('<style>[open] summary{color:red}</style><details open><summary>How long?</summary>A</details><details><summary>How much?</summary>B</details>');
  assert.deepEqual(accordions.map((a) => [a.count, a.text]), [[2, 'How much?']]);
});

test('the new controls do not take the time of buttons and badges', { timeout: 60_000 }, async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const button = (i: number, extra = '') => `<button ${extra} style="background:rgb(${i * 9},90,90);border:0;border-radius:${i}px;padding:10px 20px">Go ${i}</button>`;
  await page.setContent(`<style>.b:hover{opacity:.5}</style>${Array.from({ length: 12 }, (_, i) => button(i + 1, 'class="b"')).join('')}${PAGE}`);
  const buttons = await extractButtonStyles(page), controls = await extractControls(page);
  const order: string[] = [];
  const watched = (kind: string, list: { states?: object }[]) => list.forEach((entry) => { const states = { ...entry.states }; Object.defineProperty(entry, 'states', { get: () => { order.push(kind); return states; } }); });
  watched('button', buttons); Object.values(controls).forEach((list) => watched('new', list));
  await measureComponentStates(page, { buttons, inputs: {}, links: [], badges: {}, ...controls });
  assert.ok(order.lastIndexOf('button') < order.indexOf('new'));
  await page.close();
});

test('a whole run measures the hover of the controls', { timeout: 60_000 }, async () => {
  const server = createServer((_, res) => res.setHeader('content-type', 'text/html').end(PAGE)).listen(0, '127.0.0.1');
  await new Promise((ready) => server.once('listening', ready));
  const spinner = { start() { return this; }, stop() { return this; }, succeed() { return this; }, fail() { return this; }, warn() { return this; }, info() { return this; }, text: '' };
  try {
    const { components } = await extractBranding(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, spinner, browser, { navigationTimeout: 60000 });
    assert.deepEqual([components.sections.length, !!components.tabs[0].states?.hover, components.iconButtons.some((b) => b.states?.hover)], [4, true, true]);
  } finally { server.close(); server.closeAllConnections(); }
});

test('carousel dots are not tabs', { timeout: 60_000 }, async () => {
  const dot = '<button role="tab" style="width:16px;height:16px"><span style="position:absolute;width:1px;height:1px;overflow:hidden">Go to slide</span></button>';
  assert.deepEqual((await measured(`<div role="tablist">${dot}${dot}${dot}</div>`)).tabs, []);
});

test('a page of one part has no sections', { timeout: 60_000 }, async () => {
  const { sections } = await measured('<main style="height:900px"><h1>Only this</h1><p>Text</p></main>');
  assert.deepEqual(sections, []);
});

test('tabs are read with the selected one apart and the hover of the others', { timeout: 60_000 }, async () => {
  const { tabs: [tabs] } = await measured(PAGE);
  assert.deepEqual([tabs.tabs, tabs.text, tabs.gap, tabs.states.default.color, tabs.states.hover?.color], [3, 'Second', '8px', 'rgb(102, 102, 102)', 'rgb(0, 85, 255)']);
  assert.deepEqual([tabs.selected?.color, tabs.selected?.borderBottom], ['rgb(0, 0, 0)', '2px solid rgb(0, 85, 255)']);
});

test('accordion rows and icon buttons are read, and a button with words or no icon is not one', { timeout: 60_000 }, async () => {
  const { accordions, iconButtons } = await measured(PAGE);
  assert.deepEqual(accordions.map((a) => [a.count, a.text, a.border, a.states.default.fontWeight]), [[2, 'How long?', '1px solid rgb(221, 221, 221)', '600']]);
  assert.deepEqual(iconButtons.map((b) => [b.count, b.text, b.box.width, b.icon.width, b.states.hover?.backgroundColor]), [[2, 'Search', 40, 20, 'rgb(204, 204, 204)']]);
});

test('DESIGN.md names the sections and controls', { timeout: 60_000 }, async () => {
  const components = { buttons: [], inputs: [], links: [], badges: [], ...await measured(PAGE) };
  const md = generateDesignMd({ url: 'https://example.com', colors: { palette: [], semantic: {}, cssVariables: {} }, typography: { styles: [], sources: {} }, spacing: { commonValues: [] }, borderRadius: { values: [] }, components } as never);
  for (const line of [/\*\*Hero section\*\*: height \d+px/, /\*\*Page sections\*\*: 3 after the hero.*usual space above the content 96px/, /\*\*Tabs\*\*:.*selected.*line 2px/, /\*\*Accordion row\*\*:/, /\*\*Icon button\*\*: size 40x40px/]) assert.match(md, line);
});

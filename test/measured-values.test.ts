import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser, type Page } from 'playwright';
import { extractBorders } from '../lib/extractors/spacing.js';
import { extractBreakpoints, extractMotion } from '../lib/extractors/breakpoints.js';
import { siteNameFromTitle } from '../lib/extractors/logo.js';
import { extractColors } from '../lib/extractors/colors.js';
import { extractBadgeStyles, extractButtonStyles } from '../lib/extractors/components.js';
import { measureComponentStates } from '../lib/extractors/component-states.js';
import { familyName } from '../lib/extractors/label.js';

let browser: Browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function on<T>(html: string, read: (page: Page) => Promise<T>): Promise<T> {
  const page = await browser.newPage();
  try { await page.setContent(html); return await read(page); } finally { await page.close(); }
}

test('a border is read from a side that is drawn', async () => {
  const { combinations } = await on('<p style="color:#0b0c0c;border-bottom:1px solid #cecece">A line under this text</p>', extractBorders);
  assert.deepEqual(combinations.map((c) => [c.width, c.style, c.color]), [['0px 0px 1px', 'solid', 'rgb(206, 206, 206)']]);
  assert.deepEqual((await on('<style>*{box-sizing:border-box}</style><i style="display:block;width:0;height:0;border:5px solid transparent;border-bottom-color:#333"></i>', extractBorders)).combinations, []);
  assert.deepEqual((await on('<p style="border:1px solid rgba(255,255,255,0)">Hidden line</p>', extractBorders)).combinations, []);
  assert.deepEqual((await on('<p style="border:1px solid transparent">Hidden line</p>', extractBorders)).combinations, []);
});

test('the palette leaves out the colour of a side that is not drawn', async () => {
  const rows = Array.from({ length: 12 }, () => '<div style="width:300px;height:40px;border:0 solid #ff00aa;border-bottom:2px solid #00aa55"></div>').join('');
  const { occurrences } = await on(rows, extractColors);
  const colors = occurrences.map(({ hex }) => hex);
  assert.ok(colors.includes('#00aa55'), JSON.stringify(colors));
  assert.ok(!colors.includes('#ff00aa'), JSON.stringify(colors));
});

test('breakpoints are read in every unit, nested or in a layer, and heights are left out', async () => {
  const css = `@media (max-width: 767.98px) { p { color: red } } @media (min-width: 40.0625em) { p { color: red } }
    @layer utilities { .a { @media (width >= 64rem) { color: red } } } @media (min-height: 500px) { p { color: red } } @media (min-width: calc(899px + 1px)) { p { color: red } }`;
  assert.deepEqual(await on(`<style>@import url("data:text/css,p{color:red}") (min-width: 812px);</style><style>${css}</style><script>CSSMediaRule = undefined</script><p>Text</p>`, extractBreakpoints),
    [{ px: '641px' }, { px: '768px' }, { px: '812px' }, { px: '900px' }, { px: '1024px' }]);
});

test('the easing of an animation keeps all its numbers', async () => {
  const { animations } = await on('<style>@keyframes spin { to { rotate: 1turn } }</style><p style="animation:spin 2s cubic-bezier(0.4, 0, 0.2, 1) infinite">Text</p>', extractMotion);
  assert.equal(animations[0].easing, 'cubic-bezier(0.4, 0, 0.2, 1)');
});

for (const [title, url, homeLink, expected] of [
  ['Button – Acme Design System', 'https://design-system.service.acme.uk/components/button/', '', 'Acme Design System'],
  ['Home – Acme Design System', 'https://design-system.service.acme.uk/', '', 'Acme Design System'],
  ['Button - Kit Design', 'https://kit.design/components/button', '', 'Kit Design'],
  ['Acme: Pricing', 'https://acme.com/pricing', '', 'Acme'],
  ['Pricing | Something Else | Blue', 'https://acme.com/pricing', 'Blue', 'Blue'],
  ['Acme - Add-ons for builders', 'https://acme.com/', '', 'Acme'],
  ["Kit Design - The world's second most popular framework for builders", 'https://kit.design/', '', 'Kit Design'],
  ['Use a service – GOV.UK Design System', 'https://design-system.service.gov.uk/patterns/use/', '', 'GOV.UK Design System'],
  ['Northwind | Build faster', 'https://nwtraders.io/en/', '', 'Northwind'],
  ['LG USA | Home Appliances', 'https://www.lg.com/us/', '', 'LG USA'],
  ['Laptops | HP', 'https://www.hp.com/laptops', '', 'HP'],
  ['Acme | Compare cards', 'https://acme.com.au/cards', '', 'Acme'],
  ['Acme | Shopping cart', 'https://shop.acme.com/cart', '', 'Acme'],
  ['Compare Acme plans | Acme', 'https://acme.com/plans', '', 'Acme'],
  ['Rocket | ⭐⭐', 'https://rocket.com/', '', 'Rocket'],
  ['Acme—Tools for builders', 'https://acme.com/', '', 'Acme'],
  ['Acme Inc | Careers', 'https://careers.acme.com/', '', 'Acme Inc'],
  ['Northwind | Community', 'https://community.nwt.com/', '', 'Northwind'],
  ['Add-ons for builders', 'https://acme.com/add-ons', '', null],
  ['Acme Design System', 'https://acme.org/', '', 'Acme Design System'],
  ['Acme Design System', 'https://design.acme.org/en-GB/', '', 'Acme Design System'],
  ['Dashboard', 'https://acme.com/', '', null],
  ['Acme builds the tools that builders love', 'https://acme.com/', '', null],
  ['Buttons - Acme Design System', 'https://acme.github.io/buttons', '', 'Acme Design System'],
  ['Welcome to the Acme Design System - Acme Design System', 'https://acme.github.io/', '', 'Acme Design System'],
  ['Northwind | Pricing', 'https://nwt.com/pricing', '', 'Northwind'],
  ['</> acme - high power tools', 'https://acme.org/', '', 'acme'],
  ['.NET | Build', 'https://dot.net/', '', '.NET'],
  ['Pricing | Vercel', 'https://vercel.com/pricing', '', 'Vercel'],
  ['Welcome Break | Motorway services', 'https://wb.com/services', '', 'Welcome Break'],
] as const) test(`the site name in "${title}" is ${expected}`, () => assert.equal(siteNameFromTitle(title, url, homeLink), expected));

async function measuredButton(html: string, csp = '') {
  const page = await browser.newPage();
  try {
    await page.route('https://acme.test/', (route) => route.fulfill({ contentType: 'text/html', body: html, headers: csp ? { 'Content-Security-Policy': csp } : {} }));
    await page.goto('https://acme.test/');
    const buttons = await extractButtonStyles(page);
    await measureComponentStates(page, { buttons, inputs: {}, links: [], badges: { all: [] } }, { budgetMs: 8000 });
    return buttons[0].states;
  } finally { await page.close(); }
}

const WORDED = `<style>button{background:#123;color:#fff;font:400 13px serif;padding:9px 20px} button b{font:600 18px serif;color:#fd0} button:hover b{color:#0f0}</style>
  <button><i style="font:900 20px 'Font Awesome'">arrow_forward</i><b>Save changes</b></button>`;

for (const csp of ['', "script-src 'self'", "script-src 'self'; require-trusted-types-for 'script'"]) {
  test(`a button has the look of the words in it, also on hover${csp && ` (${csp})`}`, async () => {
    const { default: rest, hover } = await measuredButton(WORDED, csp);
    assert.deepEqual([rest.fontFamily, rest.fontSize, rest.fontWeight, rest.color], ['serif', '18px', '600', 'rgb(255, 221, 0)']);
    assert.equal(hover?.color, 'rgb(0, 255, 0)');
  });
}

for (const [what, html, color, hover] of [
  ['a slow transition on the words', '<style>button{background:#123;color:#fff;padding:9px 20px} span{transition:all .8s} button:hover{background:#f00;color:#ff0}</style><button><span>Go now</span></button>', 'rgb(255, 255, 255)', { backgroundColor: 'rgb(255, 0, 0)', color: 'rgb(255, 255, 0)' }],
  ['words with an endless animation', '<style>@keyframes a{50%{color:#00f}} button{background:#123;color:#fff;padding:9px 20px} span{animation:a .2s steps(1) infinite} button:hover{background:#f00}</style><button><span>Go now</span></button>', null, { backgroundColor: 'rgb(255, 0, 0)' }],
  ['words that move without end', '<style>@keyframes a{50%{transform:scale(1.1)}} button{background:#123;color:#fff;padding:9px 20px} span{display:inline-block;animation:a .2s infinite} button:hover span{color:#ff0}</style><button><span>Go now</span></button>', 'rgb(255, 255, 255)', { color: 'rgb(255, 255, 0)' }],
  ['words that only show on hover', '<style>button{background:#123;color:#fff;padding:9px 20px} span{display:none;color:#ff0} button:hover span{display:inline}</style><button>Go<span> to the pricing page</span></button>', 'rgb(255, 255, 255)', null],
  ['a long badge beside short words', '<button style="background:#123;color:#fff;padding:9px 20px">Hi <span style="color:#f0f">999 new messages</span></button>', 'rgb(255, 255, 255)', null],
  ['words drawn with a gradient', '<button style="background:#123;color:#fff;padding:9px 20px"><span style="color:transparent">Go now</span></button>', 'rgb(255, 255, 255)', null],
] as const) test(`a button is read right with ${what}`, async () => {
  const states = await measuredButton(html);
  if (color) assert.equal(states.default.color, color);
  assert.deepEqual(states.hover, hover);
});

for (const [family, expected] of [
  ['Geist-b17c5c92c1d3a205', 'Geist'], ['__JetBrains_Mono_1ea6b4', 'JetBrains Mono'], ['Source Sans 3', 'Source Sans 3'], ['Route-159', 'Route-159'],
]) test(`the font "${family}" is ${expected}`, () => assert.equal(familyName(family), expected));

const pill = (fill: string, text: string) => `<button style="background:${fill};color:#fff;padding:9px 20px">${text}</button>`;
async function buttonsOf(html: string, preview = pill('#00703c', 'Save and continue')) {
  const page = await browser.newPage();
  try {
    await page.route('https://acme.test/**', (route) => route.fulfill({ contentType: 'text/html', body: route.request().url() === 'https://acme.test/' ? html : preview }));
    await page.goto('https://acme.test/', { waitUntil: 'load' });
    const buttons = await extractButtonStyles(page);
    await measureComponentStates(page, { buttons, inputs: {}, links: [], badges: { all: [] } }, { budgetMs: 4000 });
    return buttons;
  } finally { await page.close(); }
}
const element = (name: string, html: string) => `<script>customElements.define('${name}', class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: 'open' }).innerHTML = ${JSON.stringify(html)}; } })</script>`;

test('buttons in web components and in frames of the same site are found', async () => {
  const buttons = await buttonsOf(`<style>acme-button:hover{--fill:#f00}</style><acme-button>Sign up now</acme-button><nav><acme-button>Menu item</acme-button></nav>
    <acme-button><svg width="60" height="30"><title>Close it</title></svg></acme-button><iframe src="/preview"></iframe><footer><iframe src="/other"></iframe></footer>
    ${element('acme-button', '<style>button{background:var(--fill,#112233);color:#fff;padding:9px 20px}</style><button><slot></slot></button>')}`);
  assert.deepEqual(buttons.map((b) => [b.text, b.states.default.backgroundColor, b.states.hover?.backgroundColor, b.source]), [
    ['Sign up now', 'rgb(17, 34, 51)', 'rgb(255, 0, 0)', undefined],
    ['Save and continue', 'rgb(0, 112, 60)', undefined, 'frame'],
  ]);
});

test('what is laid over the page by a widget, a notice or an ad is not a button of the site', async () => {
  const buttons = await buttonsOf(`${pill('#112233', 'Buy it now')}<acme-chat></acme-chat><acme-notice></acme-notice><iframe srcdoc='${pill('#ff00ff', 'Ad of today')}'></iframe><iframe id="w"></iframe><iframe id="v" src=""></iframe><iframe src="/cookie-notice"></iframe><iframe src="/cmp" title="Cookie consent"></iframe>
    <script>onload=()=>{for(const f of [w,v]){const d=f.contentDocument;d.open();d.write('${pill('#ff00ff', 'Chat with us')}');d.close()}}</script>
    <acme-layer></acme-layer>${element('acme-layer', `<div style="position:fixed;inset:0"><h1>Your privacy</h1>We use cookies ${'and partners '.repeat(200)}${pill('#ff0000', 'Accept them')}</div>`)}${element('acme-chat', `<div style="position:fixed;bottom:0">${pill('#ff0000', 'Ask us')}</div>`)}${element('acme-notice', `<div role="dialog">${pill('#ff0000', 'Accept all')}</div>`)}`);
  assert.deepEqual(buttons.map((b) => b.text), ['Buy it now']);
});

test('buttons of an app that fills the screen are buttons of the site', async () => {
  const buttons = await buttonsOf(`<acme-app></acme-app>${element('acme-app', `<div style="position:fixed;inset:0">${pill('#112233', 'Create project')}</div>`)}`);
  assert.deepEqual(buttons.map((b) => b.text), ['Create project']);
});

test('the buttons of the page come before those in frames', async () => {
  const many = (n: number, from: number) => Array.from({ length: n }, (_, i) => pill(`rgb(${from + i}, 20, 90)`, `Button ${from + i}`)).join('');
  const buttons = await buttonsOf(`<iframe src="/preview" height="600"></iframe><div style="height:2000px"></div>${many(10, 100)}`, many(14, 10));
  assert.equal(buttons.slice(0, 10).every((b) => !b.source), true);
  assert.equal(buttons.length, 16);
});

for (const name of ['matches', 'host', 'shadowRoot', 'getRootNode']) test(`a form field or a form named ${name} does not hide the buttons`, async () => {
  assert.equal((await buttonsOf(`<form name="${name}"><input name="${name}"></form>${pill('#112233', 'Buy it now')}`)).length, 1);
});

test('a badge has its font', async () => {
  const page = await browser.newPage();
  await page.setContent('<span class="badge" style="background:#123;color:#fff;padding:4px 8px;font:600 12px __Inter_1ea6b4, serif">New</span>');
  assert.equal((await extractBadgeStyles(page)).all[0].fontFamily, 'Inter');
  await page.close();
});

test('an app that fills the window keeps its buttons when it links to a cookie policy', async () => {
  const page = await browser.newPage();
  await page.setContent('<acme-app></acme-app>');
  await page.evaluate(() => {
    document.querySelector('acme-app')!.attachShadow({ mode: 'open' }).innerHTML =
      `<div style="position:fixed;inset:0;overflow:auto"><nav><a href="#">Cookie policy</a></nav><button style="background:#123456;color:#fff;padding:10px 20px">Start now</button>${'<p>Plain copy about the product.</p>'.repeat(80)}</div>`;
  });
  assert.deepEqual((await extractButtonStyles(page)).map((b: { text: string }) => b.text), ['Start now']);
  await page.close();
});

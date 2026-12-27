import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { extractColors } from '../lib/extractors/colors.js';

let browser: Browser;
let page: Page;

before(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
after(async () => { await browser?.close(); });

const read = async (body: string, script = '') => {
  await page.goto('data:text/html,' + encodeURIComponent(`<!doctype html><body>${body}<script>${script}</script></body>`));
  return extractColors(page);
};
const button = (fill: string, extra = '') => `<button style="background:${fill};color:#fff;border:0;width:160px;height:44px" ${extra}>Buy now</button>`;
const part = (name: string, inner: string) => `<${name}><template shadowrootmode="open">${inner}</template></${name}>`;
const PINK = '#d5006d', pink = button(PINK);
const BLUE = 'rgb(0, 80, 208)', blue = button('#0050d0');
const system = part('acme-card', `<p>Card</p>${part('acme-button', pink)}`) + part('acme-button', pink) + part('acme-menu', '<p>Menu</p>');
const primary = async (body: string, script = '') => (await read(body, script)).semantic.primary;

test('colours in the shadow roots of a component library join the palette, nested ones too, and choose no role', async () => {
  const colors = await read(`<p>Text</p>${system}`);
  assert.deepEqual(colors.palette.find((c) => c.normalized === PINK)?.sources, ['web component']);
  assert.equal(colors.semantic.primary, undefined);
});

test('a widget from elsewhere does not take the primary', async () => {
  const widget = part('promo-widget', button('#ff6600', 'class="btn-primary"').repeat(4));
  assert.equal(await primary(blue.repeat(3) + widget), BLUE);
  assert.equal(await primary(button('#0050d0', 'class="btn-primary"').repeat(3) + widget), BLUE);
});

test('a consent banner, also one built from the site\'s own components, gives no colour', async () => {
  for (const banner of [`<div class="cookie-consent">${system}</div>`, part('cookie-banner', system), part('usercentrics-root', system), `<div><template shadowrootmode="open">${pink}${pink}</template></div>`]) {
    const colors = await read(blue.repeat(3) + banner);
    assert.equal(colors.semantic.primary, BLUE);
    assert.ok(!colors.palette.some((c) => c.normalized === PINK));
  }
});

test('an element that redefines shadowRoot does not stop the reading', async () => {
  const define = (body: string) => `for (const n of ['a','b','c']) customElements.define('odd-' + n, class extends HTMLElement { get shadowRoot() { ${body} } })`;
  const odd = '<odd-a></odd-a><odd-b></odd-b><odd-c></odd-c>';
  assert.equal(await primary(blue.repeat(3) + odd, define('throw new Error()')), BLUE);
  assert.equal(await primary(blue.repeat(3) + odd, define('return this.root ??= Object.assign(document.querySelector("odd-a").attachShadow({ mode: "closed" }))')), BLUE);
});

test('elements in shadow roots do not push a colour of the page out of the palette', async () => {
  const crowd = ['acme-a', 'acme-b', 'acme-c'].map((name) => part(name, '<i style="color:#333">a</i>'.repeat(300))).join('');
  const colors = await read('<a style="color:#0b6e4f">Text</a>'.repeat(4) + crowd);
  assert.ok(colors.palette.some((c) => c.normalized === '#0b6e4f'));
});

test('a class on the page outranks the same class inside a component', async () => {
  const player = ['bar', 'time', 'play'].map((name) => part(`media-${name}`, button('#ff6600', 'class="primary"'))).join('');
  assert.equal(await primary(button('#0050d0', 'class="btn-primary"').repeat(3) + player), BLUE);
});

test('components move no role that the page itself gives', async () => {
  const links = '<style>:root{--brand:#0050d0}</style>' + '<a href="/" style="color:#0050d0">Link</a>'.repeat(30);
  const black = button('#000').repeat(4);
  const dark = button('#2b2f36', 'class="btn-primary"').repeat(3);
  const accented = blue.repeat(3) + '<a class="card" style="color:#0a7a3c">Text</a>'.repeat(12);
  for (const body of [blue.repeat(2), links, links.replace('--brand', 'x'), black, dark, accented]) {
    const [alone, both] = [await read(body), await read(body + system.repeat(4))];
    assert.deepEqual(both.semantic, alone.semantic);
    assert.deepEqual(both.palette.slice(0, alone.palette.length), alone.palette);
    assert.ok(both.palette.some((c) => c.normalized === PINK));
  }
});

test('a component that breaks the reading leaves the colours of the page', async () => {
  const form = '<form><input name="closest"></form>';
  assert.equal(await primary(blue.repeat(3) + part('acme-form', form) + system), BLUE);
});

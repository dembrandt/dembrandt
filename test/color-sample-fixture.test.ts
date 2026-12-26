import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { extractColors } from '../lib/extractors/colors.js';

const BRAND = '#133174';
const SWATCH = ['#ea580c', '#38bdf8', '#16a34a', '#eab308', '#a855f7'];

function page_(body: string): string {
  return `<!doctype html><html><head><style>*{margin:0;padding:0;box-sizing:border-box}</style></head>` +
    `<body style="background:#ffffff">${body}</body></html>`;
}

function hero(): string {
  return `<header class="hero" style="background:${BRAND};width:1200px;height:400px">` +
    `<button class="cta" style="background:${BRAND};width:180px;height:48px">Start</button></header>`;
}

/**
 * Repeated, because one occurrence of a colour never reaches the palette on its
 * own. A strip that appears once is filtered by usage and the assertion below
 * would pass with the swatch rule removed.
 */
function swatchStrip(rows = 8): string {
  const strip = `<div class="demo">` +
    SWATCH.map((c) => `<div style="background:${c};width:64px;height:64px"></div>`).join('') +
    `</div>`;
  return strip.repeat(rows);
}

let browser: Browser | null = null;
let page: Page | null = null;

before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
});

after(async () => {
  await browser?.close();
});

async function paletteOf(html: string) {
  await page!.setContent(html);
  const result = await extractColors(page!);
  return result.palette.map((entry) => String(entry.normalized ?? '').toLowerCase());
}

test('a swatch strip does not enter the palette', async () => {
  const palette = await paletteOf(page_(hero() + swatchStrip()));
  for (const swatch of SWATCH) {
    assert.ok(!palette.includes(swatch), `${swatch} is documentation, not brand colour`);
  }
  assert.ok(palette.includes(BRAND), 'the real brand colour survives');
});

test('a row of cards sharing one fill is not mistaken for a swatch strip', async () => {
  const cards = Array.from({ length: 5 }, () =>
    `<div class="card" style="background:${BRAND};width:64px;height:64px"></div>`).join('');
  const palette = await paletteOf(page_(`<div class="grid">${cards}</div>`));
  assert.ok(palette.includes(BRAND), 'cards are real surfaces and keep their colour');
});

test('an element labelled with its own colour value is skipped', async () => {
  const labelled = Array.from({ length: 10 }, () =>
    `<div style="background:${SWATCH[0]};width:300px;height:80px">${SWATCH[0]}</div>`).join('');
  const palette = await paletteOf(page_(hero() + labelled));
  assert.ok(!palette.includes(SWATCH[0]), 'a colour that names itself is a sample');
});

test('colours inside a code block are documentation', async () => {
  const snippet = Array.from({ length: 12 }, () =>
    `<pre><code style="background:${SWATCH[1]};display:block;width:400px;height:60px">` +
    `--brand: ${SWATCH[1]}</code></pre>`).join('');
  const palette = await paletteOf(page_(hero() + snippet));
  assert.ok(!palette.includes(SWATCH[1]), 'a code sample is not chrome');
});

test('fewer than four equal blocks is too small a run to call a strip', async () => {
  const trio = SWATCH.slice(0, 3);
  const row = `<div class="grid">` +
    trio.map((c) => `<div class="card" style="background:${c};width:64px;height:64px"></div>`).join('') +
    `</div>`;
  const palette = await paletteOf(page_(hero() + row.repeat(4)));
  assert.ok(trio.every((c) => palette.includes(c)), 'three-wide rows stay in the palette');
});

/**
 * dembrandt.com's own demo: each swatch sits in its own row beside the hex it
 * names, so the swatches are cousins and never four equal siblings. The strip
 * rule cannot see it, and the landing page elected its documentation orange as
 * primary for a month (DEM-253).
 */
function swatchRows(rows = 8): string {
  const list = `<div class="demo">` +
    SWATCH.map((c) =>
      `<div><span style="background:${c};width:10px;height:10px;display:inline-block"></span>` +
      `<span>${c}</span><span>role</span></div>`).join('') +
    `</div>`;
  return list.repeat(rows);
}

test('a swatch labelled by the hex next to it is a sample, not a sibling strip', async () => {
  const palette = await paletteOf(page_(hero() + swatchRows()));
  for (const swatch of SWATCH) {
    assert.ok(!palette.includes(swatch), `${swatch} is documentation, not brand colour`);
  }
  assert.ok(palette.includes(BRAND), 'the real brand colour survives');
});

const wrapped = (fills: string[]) => fills.map((fill) => `<div><div style="background:${fill};width:300px;height:60px">Name</div></div>`).join('');
const manyFills = (n: number) => Array.from({ length: n }, (_, i) => `#${(0x30 + i * 9).toString(16)}20a0`);

test('a chart of wrapped colour boxes does not enter the palette', async () => {
  const fills = manyFills(12);
  const palette = await paletteOf(page_(hero() + wrapped([...fills, ...fills, ...fills])));
  assert.deepEqual(palette.filter((hex) => fills.includes(hex)), []);
});

test('boxes of one size in a few fills are the design, not a chart', async () => {
  const fills = ['#a02060', '#20a060', '#6020a0'];
  const palette = await paletteOf(page_(hero() + wrapped([...fills, ...fills, ...fills, ...fills])));
  assert.deepEqual(fills.filter((hex) => !palette.includes(hex)), []);
});

const cards = (fills: string[], tag = 'div', style = '') => fills.map((fill) => `<div><${tag} style="display:block;background:${fill};width:300px;height:60px;${style}">Name</${tag}></div>`).join('');
for (const [what, html] of [
  ['a brand on every second card of a grid', cards(manyFills(12).flatMap((fill) => ['#d4145a', fill]))],
  ['a brand button the size of many category buttons', cards(['#d4145a', '#d4145a', '#d4145a', ...manyFills(12)], 'button')],
  ['a brand on buttons made of a plain box', cards(['#d4145a', '#d4145a', ...manyFills(12)]).replaceAll('<div><div', '<div><div class="btn"')],
  ['names in the brand colour on pale cards', cards(manyFills(12), 'div', 'color:#d4145a;border:1px solid #d4145a').replaceAll('<div><div', '<div class="card"><div class="card-name"')],
]) test(`a colour chart does not swallow ${what}`, async () => {
  assert.ok((await paletteOf(page_(html + '<p>Plain copy.</p>'.repeat(60)))).includes('#d4145a'));
});

test('a colour chart is still told on a page whose body has a button class', async () => {
  const apart = ['#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6', '#bcf60c', '#008080', '#9a6324', '#800000'];
  const html = page_(cards([...apart, ...apart, ...apart])).replace('<body', '<body class="button docs has-btn-primary"');
  assert.deepEqual((await paletteOf(html)).filter((hex) => hex !== '#ffffff'), []);
});

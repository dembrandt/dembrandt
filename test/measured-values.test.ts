import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser, type Page } from 'playwright';
import { extractBorders } from '../lib/extractors/spacing.js';
import { extractBreakpoints, extractMotion } from '../lib/extractors/breakpoints.js';
import { extractColors } from '../lib/extractors/colors.js';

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
    @layer utilities { .a { @media (width >= 64rem) { color: red } } } @media (min-height: 500px) { p { color: red } }`;
  assert.deepEqual(await on(`<style>${css}</style><p>Text</p>`, extractBreakpoints), [{ px: '641px' }, { px: '768px' }, { px: '1024px' }]);
});

test('the easing of an animation keeps all its numbers', async () => {
  const { animations } = await on('<style>@keyframes spin { to { rotate: 1turn } }</style><p style="animation:spin 2s cubic-bezier(0.4, 0, 0.2, 1) infinite">Text</p>', extractMotion);
  assert.equal(animations[0].easing, 'cubic-bezier(0.4, 0, 0.2, 1)');
});

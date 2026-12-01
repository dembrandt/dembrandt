import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { readDom } from '../lib/dom/read.js';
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

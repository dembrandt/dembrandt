import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { extractButtonStyles } from '../lib/extractors/components.js';
import { extractColors } from '../lib/extractors/colors.js';

let browser: Browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function on<T>(html: string, read: (page: import('playwright').Page) => Promise<T>): Promise<T> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.setContent(`<body style="margin:0;font:16px Arial;background:#fff;color:#000">${html}`);
  const result = await read(page);
  await page.close();
  return result;
}
const samples = Array.from({ length: 12 }, (_, i) => `<button style="background:rgb(${i * 9},90,90);height:32px;width:90px;border:0">Sample ${i}</button>`).join('');

test('a link that looks like a button is not crowded out by sample buttons', { timeout: 60_000 }, async () => {
  const buttons = await on(`${samples}<a href="/start" style="display:inline-block;background:#228be6;color:#fff;padding:10px 20px;border-radius:8px">Get started</a>`, extractButtonStyles);
  assert.ok(buttons.some(({ text }) => text === 'Get started'), JSON.stringify(buttons.map(({ text }) => text)));
  assert.equal(buttons.length, 13);
});

test('a badge is apart from the label and a hidden label is left out', { timeout: 60_000 }, async () => {
  const buttons = await on(`<button style="height:40px;background:#ddd"><span style="display:inline-flex">12</span>Send files</button>
    <button style="height:41px;background:#ccc"><span style="display:none">Group</span>Button Group</button><button style="height:42px;background:#bbb">Re<b>ad</b></button>`, extractButtonStyles);
  assert.deepEqual(buttons.map(({ text }) => text).sort(), ['12 Send files', 'Button Group', 'Read']);
});

test('the open page in a menu is not a button', { timeout: 60_000 }, async () => {
  const link = (more: string) => `<a href="/x" ${more} style="display:block;width:200px;height:36px;background:#ccfbf1">Installation</a>`;
  assert.deepEqual(await on(`<div>${link('aria-current="page"')}</div><aside>${link('')}</aside>`, extractButtonStyles), []);
});

test('a chart color does not replace the black of the buttons as primary', { timeout: 60_000 }, async () => {
  const html = (token: string) => `<style>:root{${token}:#2b7fff}</style>${Array.from({ length: 4 }, (_, i) => `<button class="btn" style="background:#000;color:#fff;height:36px;width:120px">Copy ${i}</button>`).join('')}<i style="display:block;width:8px;height:8px;background:var(${token})"></i><i style="display:block;width:8px;height:8px;background:var(${token})"></i>`;
  const primary = async (token: string) => (await on(html(token), extractColors)).semantic.primary;
  assert.equal(await primary('--chart-2'), 'rgb(0, 0, 0)');
  assert.equal(await primary('--brand'), 'rgb(43, 127, 255)');
});

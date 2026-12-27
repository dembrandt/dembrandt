import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { extractColors } from '../lib/extractors/colors.js';

let browser: Browser;
let page: Page;

before(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
after(async () => { await browser?.close(); });

const copy = 'Reading text that goes on for a while. '.repeat(6);

async function textOf(html: string) {
  await page.setContent(`<!doctype html><html>${html}</html>`);
  return (await extractColors(page)).semantic.text;
}

test('the browser black on a body that paints no text is not the text colour', async () => {
  assert.equal(await textOf(`<body><main style="color:#0b0c0c"><p>${copy}</p><p>${copy}</p></main></body>`), 'rgb(11, 12, 12)');
});

test('the colour set on the body stays when it paints text, also beside a larger grey', async () => {
  assert.equal(await textOf(`<body style="color:#111827"><p>${copy}</p><p style="color:#6b7280">${copy}${copy}${copy}</p></body>`), 'rgb(17, 24, 39)');
});

test('a colour the site set on the body is kept even when greyer text fills the page', async () => {
  assert.equal(await textOf(`<body style="color:#1f2328"><h1>Title</h1><p style="color:#58635b">${copy}${copy}</p></body>`), 'rgb(31, 35, 40)');
});

test('links and text the page surface would hide do not become the text colour', async () => {
  assert.equal(await textOf(`<body style="color:#222222;background:#ffffff"><nav><a href="/a" style="color:#0050ff">${copy}</a></nav><div style="background:#000000;color:#ffffff"><p>${copy}</p></div></body>`), 'rgb(34, 34, 34)');
});

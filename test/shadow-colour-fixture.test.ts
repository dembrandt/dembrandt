import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { extractColors } from '../lib/extractors/colors.js';

let browser: Browser;
let page: Page;

before(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
after(async () => { await browser?.close(); });

const host = (inner: string, mode = 'open') => `<x-card><template shadowrootmode="${mode}">${inner}</template></x-card>`;
const read = async (body: string) => {
  await page.goto('data:text/html,' + encodeURIComponent(`<!doctype html><body>${body}</body>`));
  return extractColors(page);
};
const cta = '<button style="background:#d5006d;color:#fff;border:0;width:160px;height:44px">Buy now</button>';

test('buttons in open shadow roots, nested ones too, decide the primary', async () => {
  const colors = await read(`<p>Text</p>${host(cta)}${host(host(cta))}`);
  assert.equal(colors.semantic.primary, 'rgb(213, 0, 109)');
  assert.ok(colors.palette.some((c) => c.normalized === '#d5006d'));
});

test('a consent banner or a chat in a shadow root gives the site no colour', async () => {
  const banner = `<div><template shadowrootmode="open">${cta}${cta}</template></div>`;
  const colors = await read(`<p>Text</p>${banner}${(host(cta) + host(cta)).replaceAll('x-card', 'acme-chat')}`);
  assert.equal(colors.semantic.primary, undefined);
  assert.ok(!colors.palette.some((c) => c.normalized === '#d5006d'));
});

test('elements in shadow roots do not push a colour of the page out of the palette', async () => {
  const text = '<a style="color:#0b6e4f">Text</a>'.repeat(4);
  const colors = await read(text + host('<i style="color:#333">a</i>'.repeat(900)));
  assert.ok(colors.palette.some((c) => c.normalized === '#0b6e4f'));
});

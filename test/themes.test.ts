import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser } from 'playwright';
import { extractBranding } from '../lib/extractors/index.js';
import { mergeResults } from '../lib/merger.js';
import { convertColor } from '../lib/colors.js';

const spinner = { text: '', start() { return this; }, stop() { return this; }, succeed() { return this; }, fail() { return this; }, warn() { return this; }, info() { return this; } };
const page = (dark: string) => `<!doctype html><title>x</title>
<style>:root{--bg:#ffffff;--ink:#111111;--line:#cccccc}${dark}
body{margin:0;background:var(--bg);color:var(--ink)}
section,input{border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:20px}</style>
<main>${'<section><p>Enough text to count as content on this page.</p></section>'.repeat(6)}<input type="text" placeholder="Name"></main>`;
const DARK = '@media (prefers-color-scheme:dark){:root{--bg:#101010;--ink:#eeeeee;--line:#444444}}';
let server: Server;
let browser: Browser;

before(async () => {
  server = createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }).end(page(req.url === '/plain' ? '' : DARK)); });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.closeAllConnections(); server?.close(); });

const run = (path: string) => extractBranding(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, spinner, browser, { navigationTimeout: 90000, darkMode: true });
const hex = (value?: string) => convertColor(value ?? '')?.hex;

test('each theme keeps the background, text, border and field colours it was read with', { timeout: 180_000 }, async () => {
  const { themes } = await run('/');
  assert.deepEqual([themes.light.background, themes.light.foreground, themes.light.border, themes.light.input].map(hex), ['#ffffff', '#111111', '#cccccc', '#cccccc']);
  assert.deepEqual([themes.dark.background, themes.dark.foreground, themes.dark.border, themes.dark.input].map(hex), ['#101010', '#eeeeee', '#444444', '#444444']);
});

test('a page that ignores dark mode has no dark theme', { timeout: 180_000 }, async () => {
  assert.deepEqual(Object.keys((await run('/plain')).themes), ['light']);
});

test('a crawl keeps both themes, and the dark one takes the primary the crawl elects', () => {
  const themes = { light: { primary: '#aa0000' }, dark: { primary: '#aa0000', border: '#444444' } };
  const site = (primary: string, rule: string) => ({
    url: 'https://example.test/', components: {}, colors: {
      semantic: { primary }, semanticEvidence: { primary: { rule } }, cssVariables: {},
      palette: [{ color: primary, normalized: primary, count: 9, onColor: '#ffffff', confidence: 'high' }],
    },
  });
  const merged = mergeResults([{ ...site('#aa0000', 'palette-fallback'), themes }, site('#0044cc', 'main-button'), site('#0044cc', 'main-button'), site('#0044cc', 'main-button')]);
  assert.equal(merged.colors.semantic.primary, '#0044cc');
  assert.equal(merged.themes.dark.primary, '#0044cc');
  assert.equal(merged.themes.dark.border, '#444444');
  assert.equal(merged.themes.light.primary, '#aa0000');
});

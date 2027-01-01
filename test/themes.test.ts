import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser } from 'playwright';
import { extractBranding } from '../lib/extractors/index.js';
import { mergeResults } from '../lib/merger.js';
import { convertColor } from '../lib/colors.js';
import type { Themes } from '../lib/formatters/shadcn.js';

const spinner = { text: '', start() { return this; }, stop() { return this; }, succeed() { return this; }, fail() { return this; }, warn() { return this; }, info() { return this; } };
const page = (dark: string) => `<!doctype html><title>x</title>
<style>:root{--bg:#ffffff;--ink:#111111;--line:#cccccc}${dark}
body{margin:0;background:var(--bg);color:var(--ink)}
section,input{border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:20px}</style>
<main>${'<section><p>Enough text to count as content on this page.</p></section>'.repeat(6)}<input type="text" placeholder="Name"></main>`;
const DARK = '@media (prefers-color-scheme:dark){:root{--bg:#101010;--ink:#eeeeee;--line:#444444}}';
const WRAPPER = `<!doctype html><title>x</title><style>body{margin:0} #app{min-height:100vh;background:#ffffff;color:#111111} @media (prefers-color-scheme:dark){#app{background:#101010;color:#eeeeee}}</style>
<div id="app"><main>${'<section style="padding:40px"><p>Enough text to count as content on this page.</p></section>'.repeat(6)}</main></div>`;
const INHERITED = WRAPPER.replace('body{margin:0}', ':root{color-scheme:light dark} body{margin:0} p{color:#777777}').replace(/;color:#(111111|eeeeee)/g, '');
const CHILDREN = WRAPPER.replace(/;color:#(111111|eeeeee)/g, ';--ink:#$1').replace('body{margin:0}', 'body{margin:0} p{color:var(--ink)}');
const OWN_TEXT = WRAPPER.replace('body{margin:0}', ':root{color-scheme:light dark} body{margin:0}').replace('#111111', '#222244').replace('#eeeeee', '#ddddaa');
const CAROUSEL = page('').replace('</main>', `<div id="slides"></div></main><script>let i=0;const draw=()=>{slides.innerHTML=('<div style="padding:30px;border:1px solid '+['#cc0000','#00aa00','#0000cc','#aa00aa','#00aaaa'][i++%5]+'">Slide text</div>').repeat(20)};draw();setInterval(draw,1500)</script>`);
const DARK_FILL = WRAPPER.replace('background:#ffffff;color:#111111', '').replace('body{margin:0}', 'body{margin:0;background:#ffffff;color:#111111}');
const cta = (label: string, id = '') => `<button ${id} class="cta btn-primary" style="background:#0044cc;color:#ffffff;padding:12px 24px;border:0">${label}</button>`;
const BUTTON = page('').replace('</main>', `${cta('Sign up')}${cta('Get started', 'id="slide"')}</main><script>let i=0;setInterval(()=>{slide.style.background=['#cc0000','#00aa00','#aa00aa','#0044cc'][i++%4]},4000)</script>`);
const LATE = WRAPPER.replace('background:#ffffff;color:#111111', 'background:#101010;color:#eeeeee').replace('body{margin:0}', 'body{margin:0;background:#ffffff;color:#111111}') + `<script>matchMedia('(prefers-color-scheme:dark)').addEventListener('change',()=>document.body.insertAdjacentHTML('beforeend','<div style="height:4000px">Late content</div>'))</script>`;
const FOCUS = `<!doctype html><title>x</title><style>body{margin:0;background:#ffffff;color:#111111} section{height:500px} input{border:1px solid #cccccc}
@media (prefers-color-scheme:dark){body{background:#101010;color:#eeeeee} input{border-color:#444444}}</style>
<main><section><h1>First</h1><p>Enough text to count as content on this page.</p><input type="text" placeholder="Name" onfocus="if (matchMedia('(prefers-color-scheme:dark)').matches) document.querySelectorAll('section').forEach((s) => { s.style.backgroundColor = '#ff00ff'; })"></section><section><h2>Second</h2><p>More text on this page.</p></section></main>`;
let server: Server;
let browser: Browser;

before(async () => {
  server = createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }).end({ '/wrapper': WRAPPER, '/inherited': INHERITED, '/children': CHILDREN, '/focus': FOCUS, '/dark-fill': DARK_FILL, '/button': BUTTON, '/late': LATE, '/own-text': OWN_TEXT, '/carousel': CAROUSEL, '/plain': page(''), '/parts': page('@media (prefers-color-scheme:dark){:root{--line:#444444}}') }[req.url ?? ''] ?? page(DARK)); });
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

test('a dark theme painted on a wrapper is found, although body stays white', { timeout: 180_000 }, async () => {
  const { themes } = await run('/wrapper');
  assert.deepEqual([themes.light.background, themes.light.foreground, themes.dark?.background, themes.dark?.foreground].map(hex), ['#ffffff', '#111111', '#101010', '#eeeeee']);
});

test('a see-through body takes its fill from the wrapper, also when the text colour of body follows the theme', { timeout: 180_000 }, async () => {
  const { themes } = await run('/inherited');
  assert.deepEqual([themes.light.foreground, themes.light.background, themes.dark?.background, themes.dark?.foreground].map(hex), ['#000000', '#ffffff', '#101010', '#ffffff']);
});

test('a wrapper that has a fill only in the dark is a dark theme', { timeout: 180_000 }, async () => {
  const { themes } = await run('/dark-fill');
  assert.deepEqual([themes.light.background, themes.light.foreground, themes.dark?.background, themes.dark?.foreground].map(hex), ['#ffffff', '#111111', '#101010', '#eeeeee']);
});

test('a page where one button changes colour by itself has no dark theme', { timeout: 180_000 }, async () => {
  assert.deepEqual(Object.keys((await run('/button')).themes), ['light']);
});

test('a dark wrapper that content added later outgrows is no theme change', { timeout: 180_000 }, async () => {
  assert.deepEqual(Object.keys((await run('/late')).themes), ['light']);
});

test('the text colour is the one most text on the wrapper has', { timeout: 180_000 }, async () => {
  const { themes } = await run('/children');
  assert.deepEqual([themes.light.foreground, themes.dark?.background, themes.dark?.foreground].map(hex), ['#111111', '#101010', '#eeeeee']);
});

test('a wrapper that sets its own text colour wins over the default one of body', { timeout: 180_000 }, async () => {
  const { themes } = await run('/own-text');
  assert.deepEqual([themes.light.foreground, themes.dark?.foreground].map(hex), ['#222244', '#ddddaa']);
});

test('a page whose slides change colour by themselves has no dark theme', { timeout: 180_000 }, async () => {
  assert.deepEqual(Object.keys((await run('/carousel')).themes), ['light']);
});

test('a dark mode that changes only the sections and borders is a theme', { timeout: 180_000 }, async () => {
  const { themes } = await run('/parts');
  assert.deepEqual([themes.light.border, themes.dark?.border].map(hex), ['#cccccc', '#444444']);
});

test('the dark run reads the page before it focuses a field', { timeout: 180_000 }, async () => {
  const { components, themes } = await run('/focus');
  assert.deepEqual(components.sections.map((s) => hex(s.backgroundColor)), ['#101010', '#101010']);
  assert.equal(hex(themes.dark?.input), '#444444');
});

const crawled = (primary: string, themes?: Themes, rule = 'main-button') => ({
  url: 'https://example.test/', components: {}, ...(themes ? { themes } : {}), colors: {
    semantic: { primary }, semanticEvidence: { primary: { rule } }, cssVariables: {},
    palette: [{ color: primary, normalized: primary, count: 9, onColor: '#ffffff', confidence: 'high' }],
  },
});

test('a crawl gives both themes the primary of one page that has the elected colour', () => {
  const inner = () => crawled('#66aaff', { light: { primary: '#0044cc' }, dark: { primary: '#66aaff' } });
  const merged = mergeResults([crawled('#aa0000', { light: { primary: '#aa0000' }, dark: { primary: '#ff5555', border: '#444444' } }, 'palette-fallback'), inner(), inner(), inner()]);
  assert.equal(merged.colors.semantic.primary, '#66aaff');
  assert.deepEqual(merged.themes, { light: { primary: '#0044cc' }, dark: { primary: '#66aaff', border: '#444444' } });
});

test('a crawl of a site without a dark theme writes the elected primary, not the homepage one', () => {
  const inner = () => crawled('#0044cc', { light: { primary: '#0044cc', 'primary-foreground': '#ffffff' } });
  const merged = mergeResults([crawled('#aa0000', { light: { primary: '#aa0000', background: '#ffffff' } }, 'palette-fallback'), inner(), inner(), inner()]);
  assert.deepEqual(merged.themes, { light: { background: '#ffffff', primary: '#0044cc', 'primary-foreground': '#ffffff' } });
});

test('a slot found only on an inner page is kept with the text colour measured on it', () => {
  const home = { light: { primary: '#0044cc', card: '#fafafa' } }, inner = { light: { primary: '#0044cc', card: '#eeeeee', 'card-foreground': '#222222', input: '#cccccc', muted: '#f0f0f0', 'muted-foreground': '#666666' } };
  assert.deepEqual(mergeResults([crawled('#0044cc', home), crawled('#0044cc', inner)]).themes?.light, { card: '#fafafa', primary: '#0044cc', muted: '#f0f0f0', 'muted-foreground': '#666666', input: '#cccccc' });
});

test('a crawl never writes a primary into a theme where no page had one', () => {
  const only = () => crawled('#0044cc', { light: { primary: '#0044cc' }, dark: { background: '#101010' } });
  assert.deepEqual(mergeResults([only(), only()]).themes?.dark, { background: '#101010' });
});

test('a crawl takes muted text from the first page where it can be read', () => {
  const themed = (muted: string, text: string) => crawled('#0044cc', { light: { background: '#ffffff', muted, 'muted-foreground': text } });
  const light = (...pages: ReturnType<typeof themed>[]) => mergeResults(pages).themes?.light;
  assert.deepEqual(light(themed('#0c7bb3', '#ffffff'), themed('#f0f0f0', '#666666')), { background: '#ffffff', muted: '#f0f0f0', 'muted-foreground': '#666666' });
  assert.equal(light(themed('#0c7bb3', '#ffffff'), themed('#0c7bb3', '#ffffff'))?.muted, '#0c7bb3');
  assert.equal(light(themed('#0c7bb3', '#ffffff'), themed('#f0f0f0', ''))?.muted, '#0c7bb3');
});

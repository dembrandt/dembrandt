import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser } from 'playwright';
import { extractBranding } from '../lib/extractors/index.js';

const spinner = { text: '', start() { return this; }, stop() { return this; }, succeed() { return this; }, fail() { return this; }, warn() { return this; }, info() { return this; } };
const page = (button: string) => `<!doctype html><title>x</title>
<style>body{margin:0;background:#fff;color:#111}body.dark{background:#101010;color:#eee}</style>
<nav><button onclick="fetch('/opened');${button}">Button</button></nav>
<main id="main"><h1>Welcome</h1>${'<p>Enough text to count as real content here today.</p>'.repeat(12)}<a href="/about">About</a></main>
<div id="panel" style="position:fixed;inset:0" hidden><a href="/zebra">Zebra link</a></div>`;
const PAGES: Record<string, string> = {
  '/theme': page("document.body.classList.toggle('dark')"),
  '/view': page("main.innerHTML='';history.pushState({},'','/search')"),
  '/menu': page('panel.hidden=false'),
  '/away': page("location.href='/other'"),
  '/popup': page("window.open('/other')"),
  '/phone': page('').replace('</style>', '@media(max-width:800px){body{background:#101010;color:#eee}}</style>'),
  '/worker': page("location.href='/other'").replace('</main>', `</main><script>navigator.serviceWorker.register('/sw.js')</script>`),
  '/cached': page("const l=document.createElement('link');l.rel='stylesheet';l.href='/menu.css';l.onload=()=>panel.hidden=false;document.head.append(l)")
    .replace('<style>', '<link rel="prefetch" as="style" href="/menu.css"><style>')
    .replace('<a href="/zebra">Zebra link</a>', '<a class="late" href="/zebra">Panel item</a>'.repeat(12)),
  '/other': '<button style="background:#7700ee;color:#fff;padding:20px">Buy</button>',
};
let opened = 0;
let left = 0;
let server: Server;
let origin: string;
let browser: Browser;

before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/opened') opened++;
    if (req.url === '/other') left++;
    if (req.url === '/sw.js') return void res.writeHead(200, { 'content-type': 'text/javascript' }).end("oninstall=()=>skipWaiting();onactivate=(e)=>e.waitUntil(clients.claim());onfetch=(e)=>e.respondWith(fetch(e.request))");
    if (req.url === '/menu.css') return void setTimeout(() => res.writeHead(200, { 'content-type': 'text/css', 'cache-control': 'max-age=600' }).end('.late{display:block;width:300px;height:200px;background:#12ab34;color:#fff}'), 900);
    res.writeHead(200, { 'content-type': 'text/html' }).end(PAGES[req.url ?? ''] ?? '');
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.closeAllConnections(); server?.close(); });

async function run(path: string, options = {}) {
  opened = left = 0;
  const result = await extractBranding(origin + path, spinner, browser, { navigationTimeout: 90000, wcag: true, voice: true, discoverLinks: 5, ...options });
  assert.ok(opened > 0, 'the button was clicked during the run');
  return result;
}

test('a theme button in the navigation does not change the measured contrast', { timeout: 180_000 }, async () => {
  const pairs = (await run('/theme')).wcag!.map((p) => `${p.fg}/${p.bg}`);
  assert.ok(pairs.includes('#111111/#ffffff'), pairs.join(' '));
  assert.ok(!pairs.includes('#eeeeee/#101010'), pairs.join(' '));
});

test('a button that replaces the page does not lose its text, links or address', { timeout: 180_000 }, async () => {
  const result = await run('/view');
  assert.match(JSON.stringify(result.voice), /Enough text to count/);
  assert.deepEqual((result as { _discoveredLinks?: string[] })._discoveredLinks, [`${origin}/about`, `${origin}/zebra`]);
  assert.equal(result.url, `${origin}/view`);
});

test('the text of a closed menu is not read as the voice of the page', { timeout: 180_000 }, async () => {
  assert.doesNotMatch(JSON.stringify((await run('/menu')).voice), /Zebra/);
});

for (const path of ['/away', '/popup', '/worker']) {
  test(`a button that loads another page is not followed (${path})`, { timeout: 180_000 }, async () => {
    const result = await run(path);
    assert.equal(left, 0, 'the other page was never requested');
    assert.equal(result.url, origin + path);
    assert.ok(!result.colors!.palette.some((c) => c.normalized === '#7700ee'));
  });
}

test('the contrast of the phone layout is not reported for the desktop page', { timeout: 180_000 }, async () => {
  const pairs = (await run('/phone', { mobile: true, voice: false })).wcag!.map((p) => `${p.fg}/${p.bg}`);
  assert.ok(pairs.includes('#111111/#ffffff'), pairs.join(' '));
  assert.ok(!pairs.some((p) => p.includes('#101010') || p.includes('#eeeeee')), pairs.join(' '));
});

test('a menu that needs a prefetched file still opens in time', { timeout: 180_000 }, async () => {
  const { palette } = (await run('/cached', { wcag: false, voice: false })).colors!;
  assert.ok(palette.some((c) => c.normalized === '#12ab34'), palette.map((c) => c.normalized).join(' '));
});

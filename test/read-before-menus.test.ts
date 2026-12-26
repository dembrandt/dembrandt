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
};
let opened = 0;
let server: Server;
let origin: string;
let browser: Browser;

before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/opened') opened++;
    res.writeHead(200, { 'content-type': 'text/html' }).end(PAGES[req.url ?? ''] ?? '');
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.closeAllConnections(); server?.close(); });

async function run(path: string) {
  opened = 0;
  const result = await extractBranding(origin + path, spinner, browser, { navigationTimeout: 90000, wcag: true, voice: true, discoverLinks: 5 });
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

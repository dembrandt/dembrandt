import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser } from 'playwright';
import { extractBranding } from '../lib/extractors/index.js';

const spinner = { text: '', start() { return this; }, stop() { return this; }, succeed() { return this; }, fail() { return this; }, warn() { return this; }, info() { return this; } };
const form = (button: string) => `<form action="/sent" method="post"><input name="q">${button}</form>`;
const PAGES: Record<string, string> = {
  '/nav': `<nav>${form('<button>Subscribe</button>')}</nav>`,
  '/popup': form('<button aria-haspopup="true">Send</button>'),
  '/consent': form('<button id="accept-cookies">Accept</button>'),
  '/dialog': `<div role="dialog">${form('<button aria-label="Close">x</button>')}</div>`,
  '/script': '<form id="f" action="/sent" method="post"></form><button aria-haspopup="true" onclick="f.submit()">Menu</button>',
  '/ajax': `<script>addEventListener('DOMContentLoaded',()=>document.forms[0].addEventListener('submit',(e)=>{e.preventDefault();fetch('/sent',{method:'POST'})}))</script>${form('<button aria-haspopup="true">Send</button>')}`,
  '/frame': '<iframe src="/consent" width="600" height="300"></iframe>',
  '/menu': form(`<button aria-expanded="false" onclick="fetch('/opened');event.preventDefault()">Menu</button>`),
};
const seen: string[] = [];
let server: Server;
let origin: string;
let browser: Browser;

before(async () => {
  server = createServer((req, res) => {
    seen.push(req.url ?? '');
    const text = '<p>Enough text to count as real content here today.</p>'.repeat(12);
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>x</title>${PAGES[req.url ?? ''] ?? ''}<main>${text}</main>`);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.closeAllConnections(); server?.close(); });

for (const path of Object.keys(PAGES)) {
  test(`no form is sent from ${path}`, { timeout: 120_000 }, async () => {
    seen.length = 0;
    await extractBranding(origin + path, spinner, browser, { navigationTimeout: 60000 });
    assert.ok(!seen.includes('/sent'), seen.join(' '));
    if (path === '/menu') assert.ok(seen.includes('/opened'), 'a menu inside a form still opens');
  });
}

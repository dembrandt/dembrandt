import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser } from 'playwright';
import { extractBranding } from '../lib/extractors/index.js';
import { isFinished } from '../lib/readiness.js';

const spinner = { text: '', start() { return this; }, stop() { return this; }, succeed() { return this; }, fail() { return this; }, warn() { return this; }, info() { return this; } };
const SMALL = '<!doctype html><title>x</title><body style="margin:0"><button style="background:#7c3aed;color:#fff">Save</button></body>';
const LATE = `<!doctype html><title>x</title><body><p>Loading</p><script>fetch('/data').then(r => r.text()).then(t => { document.body.innerHTML = t; })</script></body>`;
const loads: string[] = [];
let server: Server;
let origin: string;
let browser: Browser;

before(async () => {
  server = createServer((req, res) => {
    loads.push(req.url ?? '');
    if (req.url === '/data') {
      setTimeout(() => res.end('<main style="width:600px;height:400px"><button style="background:#0f766e;color:#fff">Late button</button></main>'), 3000);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(req.url === '/late' ? LATE : SMALL);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.closeAllConnections(); server?.close(); });

test('a small finished local page is read once, without the waits for a large block', { timeout: 180_000 }, async () => {
  const start = Date.now();
  const result = await extractBranding(`${origin}/small`, spinner, browser, { navigationTimeout: 90000 });
  assert.ok(Date.now() - start < 20_000, `took ${Date.now() - start}ms`);
  assert.equal(loads.filter((u) => u === '/small').length, 1);
  assert.ok(result.colors.palette.some((c) => c.normalized === '#7c3aed'));
});

test('a local page that is still fetching is waited for', { timeout: 180_000 }, async () => {
  const result = await extractBranding(`${origin}/late`, spinner, browser, { navigationTimeout: 90000 });
  assert.ok(result.colors.palette.some((c) => c.normalized === '#0f766e'));
});

test('only a page that stopped loading and changing is finished', () => {
  const done = { ms: 1, networkIdle: true, fontsSettled: true, endedBy: 'quiet' as const };
  assert.equal(isFinished(done), true);
  assert.equal(isFinished({ ...done, networkIdle: false }), false);
  assert.equal(isFinished({ ...done, fontsSettled: false }), false);
  assert.equal(isFinished({ ...done, endedBy: 'cap' }), false);
});

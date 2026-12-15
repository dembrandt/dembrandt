import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser } from 'playwright';
import { extractBranding } from '../lib/extractors/index.js';
import { isFinished } from '../lib/readiness.js';

const spinner = { text: '', start() { return this; }, stop() { return this; }, succeed() { return this; }, fail() { return this; }, warn() { return this; }, info() { return this; } };
const SMALL = '<!doctype html><title>x</title><body style="margin:0"><button style="background:#7c3aed;color:#fff">Save</button></body>';
const LATE = `<!doctype html><title>x</title><body><p>Loading</p><script>fetch('/data').then(r => r.text()).then(t => { document.body.innerHTML = t; })</script></body>`;
const RENDER = `document.body.innerHTML = '<main style="width:600px;height:400px"><button style="background:#0f766e;color:#fff">Late button</button></main>'`;
const TIMER = `<!doctype html><title>x</title><body><p>Loading</p><script>setTimeout(() => { ${RENDER} }, 5000)</script></body>`;
const SOCKET = `<!doctype html><title>x</title><body><div id="root"></div><script>new WebSocket('ws://' + location.host).onmessage = () => { ${RENDER} }</script></body>`;
const IMAGE = '<!doctype html><title>x</title><body><svg width="120" height="60"><rect width="120" height="60" fill="#0f766e"/></svg></body>';
const PAGES: Record<string, string> = { '/late': LATE, '/timer': TIMER, '/socket': SOCKET, '/image': IMAGE };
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
    res.end(PAGES[req.url ?? ''] ?? SMALL);
  });
  server.on('upgrade', (req, socket) => {
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.on('error', () => {});
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    setTimeout(() => socket.write(Buffer.from([0x81, 1, 65])), 5000);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.closeAllConnections(); server?.close(); });

test('a small finished local page is read once, without a second wait or a reload', { timeout: 180_000 }, async () => {
  const start = Date.now();
  const result = await extractBranding(`${origin}/small`, spinner, browser, { navigationTimeout: 90000 });
  assert.ok(Date.now() - start < 30_000, `took ${Date.now() - start}ms`);
  assert.equal(loads.filter((u) => u === '/small').length, 1);
  assert.ok(result.colors.palette.some((c) => c.normalized === '#7c3aed'));
});

test('a local page that shows only an image is not loaded again', { timeout: 180_000 }, async () => {
  await extractBranding(`${origin}/image`, spinner, browser, { navigationTimeout: 90000 });
  assert.equal(loads.filter((u) => u === '/image').length, 1);
});

test('a local page that is still fetching is waited for', { timeout: 180_000 }, async () => {
  const result = await extractBranding(`${origin}/late`, spinner, browser, { navigationTimeout: 90000 });
  assert.ok(result.colors.palette.some((c) => c.normalized === '#0f766e'));
});

for (const path of ['/timer', '/socket']) {
  test(`a quiet local page that renders five seconds later is read in full: ${path}`, { timeout: 180_000 }, async () => {
    const result = await extractBranding(`${origin}${path}`, spinner, browser, { navigationTimeout: 90000 });
    assert.ok(result.colors.palette.some((c) => c.normalized === '#0f766e'));
  });
}

test('only a page that stopped loading and changing is finished', () => {
  const done = { ms: 1, networkIdle: true, fontsSettled: true, endedBy: 'quiet' as const };
  assert.equal(isFinished(done), true);
  assert.equal(isFinished({ ...done, networkIdle: false }), false);
  assert.equal(isFinished({ ...done, fontsSettled: false }), false);
  assert.equal(isFinished({ ...done, endedBy: 'cap' }), false);
});

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser } from 'playwright';
import { refusedBy, startGuardProxy, type GuardProxy, type LookupAll } from '../lib/guard-proxy.js';

const lan = Object.values(networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address;
const seen: string[] = [];
let server: Server;
let port: number;
let browser: Browser;

before(async () => {
  server = createServer((req, res) => {
    seen.push(`${req.headers.host}${req.url}`);
    if (req.url === '/hop') { res.writeHead(302, { location: `http://${lan}:${port}/secret` }); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/html', 'x-kept': 'yes' });
    if (req.url === '/page') {
      res.end(`<h1>ok</h1><iframe src="http://${lan}:${port}/frame"></iframe><img src="http://${lan}:${port}/img"><script>new WebSocket('ws://${lan}:${port}/ws');fetch('http://flip.test:${port}/flip',{mode:'no-cors'}).catch(()=>{})</script>`);
      return;
    }
    res.end(`<h1>${req.method} ${req.url}</h1>`);
  });
  await new Promise<void>((ok) => server.listen(0, '0.0.0.0', ok));
  port = (server.address() as AddressInfo).port;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.closeAllConnections(); server?.close(); });

const names: LookupAll = (host, done) => done(null, host === 'flip.test' ? [{ address: '10.0.0.5', family: 4 }] : [{ address: '127.0.0.1', family: 4 }]);

async function open(path: string, local: boolean, host = '127.0.0.1') {
  seen.length = 0;
  const guard: GuardProxy = await startGuardProxy({ local, lookupAll: names });
  const context = await browser.newContext({ proxy: { server: guard.server, bypass: '<-loopback>' } });
  const page = await context.newPage();
  try {
    const response = await page.goto(`http://${host}:${port}${path}`, { waitUntil: 'networkidle' }).catch((err: Error) => err);
    return { response, text: await page.textContent('body').catch(() => ''), refused: [...guard.refused], failed: [...guard.failed] };
  } finally {
    await context.close();
    await guard.close();
  }
}

test('a local page loads through the guard by address and by name', async () => {
  const byAddress = await open('/plain?q=1', true);
  assert.match(byAddress.text ?? '', /GET \/plain\?q=1/);
  const byName = await open('/plain', true, 'dev.test');
  assert.match(byName.text ?? '', /GET \/plain/);
  assert.deepEqual(seen.filter((s) => s.endsWith('/plain')), [`dev.test:${port}/plain`]);
});

test('a frame, an image, a socket and a name that turns private never reach the private host', { skip: !lan && 'no network interface' }, async () => {
  const { text, refused } = await open('/page', true);
  assert.match(text ?? '', /ok/);
  assert.deepEqual(refused.sort(), [lan, 'flip.test'].sort());
  assert.deepEqual(seen.filter((s) => /frame|img|ws|flip/.test(s)), []);
});

test('a redirect to a private host fails before the request is made', { skip: !lan && 'no network interface' }, async () => {
  const { response, refused } = await open('/hop', true);
  assert.ok(response instanceof Error);
  assert.match(refusedBy({ refused: new Set(refused) } as unknown as GuardProxy, response.message) ?? '', /led the browser to/);
  assert.deepEqual(refused, [lan]);
  assert.ok(!seen.some((s) => s.includes('/secret')));
});

test('a run for a public page reaches nothing on this machine', async () => {
  for (const host of ['127.0.0.1', 'dev.test']) {
    const { response, refused } = await open('/plain', false, host);
    assert.ok(response instanceof Error, host);
    assert.deepEqual(refused, [host]);
  }
  assert.deepEqual(seen, []);
});

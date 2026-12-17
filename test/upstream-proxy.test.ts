import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import http, { createServer, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { chromium, type Browser } from 'playwright';
import { guardLaunch, guardReason, startGuardProxy, type LookupAll } from '../lib/guard-proxy.js';
import { launchProxy, upstreamProxy } from '../lib/upstream-proxy.js';

const WANTED = `Basic ${Buffer.from('user:p@ss').toString('base64')}`;
const asked: string[] = [];
let site: Server;
let proxy: Server;
let sitePort: number;
let proxyPort: number;
let browser: Browser;

const names: LookupAll = (host, done) => done(null, [{ address: host === 'inside.test' ? '10.0.0.5' : '93.184.216.34', family: 4 }]);
const portOf = (server: Server) => (server.address() as AddressInfo).port;
const env = (login = 'user:p%40ss@') => ({ HTTP_PROXY: `http://${login}127.0.0.1:${proxyPort}`, HTTPS_PROXY: `http://${login}127.0.0.1:${proxyPort}` });

before(async () => {
  site = createServer((req, res) => {
    assert.equal(req.headers['proxy-authorization'], undefined);
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<h1>${req.url === '/page' ? 'page' : 'inner'}</h1><img src="http://inside.test/a.png"><img src="http://169.254.169.254/b.png">`);
  });
  proxy = createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    if (req.headers['proxy-authorization'] !== WANTED) { res.writeHead(407); res.end(); return; }
    const { pathname } = new URL(req.url ?? '');
    fetch(`http://127.0.0.1:${sitePort}${pathname}`).then((r) => r.text()).then((body) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(body); });
  });
  proxy.on('connect', (req, client, head) => {
    asked.push(`CONNECT ${req.url}`);
    if (req.headers['proxy-authorization'] !== WANTED) { client.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n'); return; }
    if (req.url?.startsWith('denied.test')) { client.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    const upstream = connect(sitePort, '127.0.0.1', () => { client.write('HTTP/1.1 200 OK\r\n\r\n'); upstream.write(head); upstream.pipe(client); client.pipe(upstream); });
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });
  await Promise.all([site, proxy].map((server) => new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))));
  [sitePort, proxyPort] = [portOf(site), portOf(proxy)];
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); for (const server of [site, proxy]) { server?.closeAllConnections(); server?.close(); } });

async function load(url: string, vars: NodeJS.ProcessEnv) {
  asked.length = 0;
  const guard = await startGuardProxy({ lookupAll: names, env: vars });
  const context = await browser.newContext({ proxy: guardLaunch(guard).proxy });
  const page = await context.newPage();
  try {
    const failure = await page.goto(url, { waitUntil: 'networkidle' }).then(() => '', (err: Error) => err.message);
    return { text: await page.textContent('body').catch(() => ''), refused: [...guard.refused].sort(), reason: guardReason(guard, url, failure) };
  } finally {
    await context.close();
    await guard.close();
  }
}

test('a page behind a proxy with a password loads, and private addresses never reach the proxy', async () => {
  const { text, refused } = await load('http://shop.test/page', env());
  assert.match(text ?? '', /page/);
  assert.deepEqual(refused, ['169.254.169.254', 'inside.test']);
  assert.ok(asked.includes('GET http://shop.test/page'));
  assert.ok(!asked.some((line) => /inside|169\.254/.test(line)), asked.join());
});

test('a tunnel goes through the proxy by name and carries both directions', async () => {
  asked.length = 0;
  const guard = await startGuardProxy({ lookupAll: names, env: env() });
  try {
    const client = connect(Number(new URL(guard.server).port), '127.0.0.1');
    client.write('CONNECT shop.test:443 HTTP/1.1\r\nHost: shop.test:443\r\n\r\n');
    assert.match(String((await once(client, 'data'))[0]), /200/);
    client.write('GET /inner HTTP/1.1\r\nHost: shop.test\r\nConnection: close\r\n\r\n');
    let body = '';
    for await (const chunk of client) body += chunk;
    assert.match(body, /inner/);
    assert.deepEqual(asked, ['CONNECT shop.test:443']);
  } finally {
    await guard.close();
  }
});

test('a request to the proxy never uses the shared agent, which Node can send through the proxy again', async (t) => {
  const shared = t.mock.method(http.globalAgent, 'createConnection');
  assert.match((await load('http://shop.test/page', env())).text ?? '', /page/);
  assert.equal(shared.mock.callCount(), 0);
});

test('a name for this machine goes direct, without the proxy password', async () => {
  asked.length = 0;
  const here: LookupAll = (_host, done) => done(null, [{ address: '127.0.0.1', family: 4 }]);
  const guard = await startGuardProxy({ local: true, lookupAll: here, env: env() });
  try {
    for (const start of ['GET http://mine.test:PORT/page HTTP/1.1', 'CONNECT mine.test:PORT HTTP/1.1']) {
      const client = connect(Number(new URL(guard.server).port), '127.0.0.1');
      client.write(`${start.replace('PORT', String(sitePort))}\r\nHost: mine.test\r\n\r\n`);
      assert.match(String((await once(client, 'data'))[0]), /200/);
      client.destroy();
    }
    assert.deepEqual(asked, []);
  } finally {
    await guard.close();
  }
});

test('a proxy problem is named as one, without the password', async () => {
  const cases: Array<[string, NodeJS.ProcessEnv, RegExp]> = [
    ['http://shop.test/', env(''), /wants a user name and password/],
    ['https://shop.test/', env('user:secretword@'), /wants a user name and password/],
    ['https://denied.test/', env(), /the proxy refused the connection/],
    ['https://shop.test/', { HTTPS_PROXY: 'http://user:secretword@127.0.0.1:1' }, /the proxy named in HTTPS_PROXY or HTTP_PROXY does not answer/],
    ['https://shop.test/', { HTTPS_PROXY: 'http://user:secretword#1@127.0.0.1:1' }, /cannot be read. Special characters/],
    ['http://shop.test/', { HTTP_PROXY: 'http://user:secretword@127.0.0.1:1' }, /the proxy named in HTTPS_PROXY or HTTP_PROXY does not answer/],
  ];
  for (const [url, vars, expected] of cases) {
    const { reason } = await load(url, vars);
    assert.match(reason ?? '', expected, url);
    assert.doesNotMatch(reason ?? '', /secretword|p@ss/);
  }
});

test('NO_PROXY and this machine go direct', () => {
  const via = (url: string, no_proxy = '') => upstreamProxy(new URL(url), true, { HTTPS_PROXY: 'proxy.test:3128', no_proxy })?.host ?? null;
  assert.equal(via('https://shop.test/'), 'proxy.test:3128');
  for (const entry of ['*', 'shop.test', '.shop.test', '*.shop.test', 'other.test, shop.test', 'other.test shop.test', 'shop.test:443']) assert.equal(via('https://www.shop.test/', entry), null, entry);
  for (const entry of ['op.test', 'shop.test:8443', 'www.shop.test.evil']) assert.equal(via('https://shop.test/', entry), 'proxy.test:3128', entry);
  assert.equal(via('https://shop.test:8443/', 'shop.test:8443'), null);
  for (const here of ['http://localhost:3000/', 'http://app.localhost/', 'http://127.0.0.1:3000/', 'http://[::1]:3000/']) assert.equal(via(here), null, here);
  assert.equal(upstreamProxy(new URL('http://shop.test/'), false, { HTTP_PROXY: 'proxy.test', no_proxy: '', NO_PROXY: 'shop.test:80' }), null);
  assert.equal(upstreamProxy(new URL('https://shop.test/'), true, { ALL_PROXY: 'socks5://proxy.test:1080' }), null);
});

test('the CLI names the proxy only where Chromium would lose its password', () => {
  const vars = { https_proxy: 'http://user:p%40ss@proxy.test:3128', NO_PROXY: 'inside.test' };
  assert.deepEqual(launchProxy(vars, 'linux'), { server: 'http://proxy.test:3128', username: 'user', password: 'p@ss', bypass: 'localhost,127.0.0.1,[::1],inside.test,*.inside.test' });
  assert.equal(launchProxy(vars, 'darwin'), undefined);
  assert.equal(launchProxy({ https_proxy: 'http://proxy.test:3128' }, 'linux'), undefined);
  assert.equal(launchProxy({}, 'linux'), undefined);
  assert.equal(launchProxy({ ...vars, NO_PROXY: '*' }, 'linux'), undefined);
  assert.equal(launchProxy({ https_proxy: 'http://user:p#s@proxy.test:3128' }, 'linux'), undefined);
});

test('a browser launched with the proxy password opens localhost and NO_PROXY subdomains directly', async () => {
  const launched = await chromium.launch({ proxy: launchProxy({ ...env(), NO_PROXY: 'skip.test' }, 'linux') });
  const page = await launched.newPage();
  const viaProxy = async (url: string) => { asked.length = 0; await page.goto(url, { waitUntil: 'commit', timeout: 3000 }).catch(() => null); return asked.some((line) => line.includes(new URL(url).host)); };
  try {
    assert.equal(await viaProxy(`http://localhost:${sitePort}/page`), false);
    assert.match(await page.textContent('body') ?? '', /page/);
    assert.equal(await viaProxy('http://www.skip.test/'), false);
    assert.equal(await viaProxy('http://shop.test/page'), true);
  } finally {
    await launched.close();
  }
});

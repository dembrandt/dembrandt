import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request, type Server } from 'node:http';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { networkInterfaces } from 'node:os';
import { connect, createServer as createTcpServer, type AddressInfo } from 'node:net';
import { chromium, type Browser } from 'playwright';
import { guardApplies, guardLaunch, guardReason, startGuardProxy, type GuardProxy, type LookupAll } from '../lib/guard-proxy.js';

const lan = Object.values(networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address;
const seen: string[] = [];
let server: Server;
let port: number;
let browser: Browser;

before(async () => {
  server = createServer((req, res) => {
    seen.push(`${req.headers.host}${req.url}`);
    if (req.url === '/hop') { res.writeHead(302, { location: `http://${lan}:${port}/secret` }); res.end(); return; }
    res.writeHead(200, { 'content-type': req.url === '/page' ? 'text/html' : 'text/plain', 'x-kept': 'yes' });
    if (req.url === '/page') {
      res.end(`<h1>ok</h1><iframe src="http://${lan}:${port}/frame"></iframe><img src="http://${lan}:${port}/img"><script>new WebSocket('ws://${lan}:${port}/ws');fetch('http://flip.test:${port}/flip',{mode:'no-cors'}).catch(()=>{})</script>`);
      return;
    }
    res.end(`${req.method} ${req.url}`);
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

test('a page cannot open WebRTC around the guard', async () => {
  const packets: number[] = [];
  const socket = createSocket('udp4', (m) => packets.push(m.length));
  await new Promise<void>((ok) => socket.bind(0, '127.0.0.1', ok));
  const stun = `stun:127.0.0.1:${socket.address().port}`;
  const probe = async (walled: boolean) => {
    packets.length = 0;
    const guard = await startGuardProxy({ local: true, lookupAll: names });
    const launched = await chromium.launch(walled ? guardLaunch(guard) : { proxy: guardLaunch(guard).proxy });
    try {
      const page = await launched.newPage();
      await page.goto(`http://127.0.0.1:${port}/plain`);
      await page.evaluate(async (urls) => {
        const pc = new RTCPeerConnection({ iceServers: [{ urls }] });
        pc.createDataChannel('x');
        await pc.setLocalDescription(await pc.createOffer());
        await new Promise((ok) => setTimeout(ok, 2000));
        pc.close();
      }, stun);
      return packets.length;
    } finally {
      await launched.close();
      await guard.close();
    }
  };
  try {
    assert.ok((await probe(false)) > 0, 'the probe sends nothing even without the policy, so it proves nothing');
    assert.equal(await probe(true), 0);
  } finally {
    socket.close();
  }
});

test('a failed page is explained by its own address, never by another host the run was refused', () => {
  const guard = { refused: new Set(['10.0.0.5']), failed: new Map([['dead.test:443', 'ENOTFOUND'], ['127.0.0.1:4000', 'ECONNREFUSED']]) } as unknown as GuardProxy;
  const empty = 'page.goto: net::ERR_EMPTY_RESPONSE';
  assert.match(guardReason(guard, 'http://10.0.0.5/x', empty) ?? '', /led the browser to 10\.0\.0\.5/);
  assert.match(guardReason(guard, 'https://dead.test/', 'net::ERR_TUNNEL_CONNECTION_FAILED') ?? '', /dead\.test:443 does not resolve/);
  assert.equal(guardReason(guard, 'http://127.0.0.1:3000/', empty), null);
  assert.equal(guardReason(guard, 'http://127.0.0.1:4000/', 'Timeout 90000ms exceeded'), null);
  assert.equal(guardReason(guard, null, empty), null);
});

test('the guard stands aside for an opt-out, a given browser, and a SOCKS proxy only the browser can use', () => {
  assert.equal(guardApplies({}, 'linux'), true);
  assert.equal(guardApplies({ HTTPS_PROXY: 'http://proxy:3128' }, 'darwin'), true);
  assert.equal(guardApplies({ HTTPS_PROXY: 'http://proxy:3128' }, 'linux'), true);
  assert.equal(guardApplies({ ALL_PROXY: 'socks5://proxy:1080' }, 'linux'), false);
  assert.equal(guardApplies({ DEMBRANDT_ALLOW_PRIVATE_FETCH: '1' }, 'darwin'), false);
  assert.equal(guardApplies({ BROWSER_CDP_ENDPOINT: 'http://localhost:9222' }, 'darwin'), false);
});

test('large headers and a bare question mark pass through unchanged', async () => {
  const echo = createServer({ maxHeaderSize: 200_000 }, (req, res) => { res.writeHead(200, { 'x-big': 'b'.repeat(60_000), 'x-url': req.url ?? '' }); res.end('ok'); });
  await new Promise<void>((ok) => echo.listen(0, '127.0.0.1', ok));
  const guard = await startGuardProxy({ local: true });
  const { port: to } = echo.address() as AddressInfo;
  try {
    const headers = await new Promise<Record<string, unknown>>((ok, bad) => {
      request({ host: '127.0.0.1', port: Number(new URL(guard.server).port), path: `http://127.0.0.1:${to}/url?`, maxHeaderSize: 200_000 }, (res) => { res.resume(); ok(res.headers); }).on('error', bad).end();
    });
    assert.equal(headers['x-url'], '/url?');
    assert.equal(String(headers['x-big']).length, 60_000);
  } finally {
    await guard.close();
    echo.closeAllConnections();
    echo.close();
  }
});

async function tunnel(guard: GuardProxy, target: string, allowHalfOpen = false) {
  const client = connect({ port: Number(new URL(guard.server).port), host: '127.0.0.1', allowHalfOpen });
  client.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
  const [reply] = await once(client, 'data') as [Buffer];
  return { client, reply };
}

test('a name the resolver blocks is refused without reading as a private address', async () => {
  const guard = await startGuardProxy({ lookupAll: (_host, done) => done(null, [{ address: '0.0.0.0', family: 4 }]) });
  try {
    const { client, reply } = await tunnel(guard, 'ads.test:443');
    client.destroy();
    assert.match(String(reply), /403/);
    assert.deepEqual([...guard.refused], []);
    assert.match(guardReason(guard, 'https://ads.test/', 'net::ERR_TUNNEL_CONNECTION_FAILED') ?? '', /blocked by the DNS resolver/);
  } finally {
    await guard.close();
  }
});

test('an upload the server has stopped reading ends instead of hanging', async () => {
  const early = createTcpServer((socket) => { socket.on('error', () => {}); socket.once('data', () => socket.end('no')); });
  await new Promise<void>((ok) => early.listen(0, '127.0.0.1', ok));
  const guard = await startGuardProxy({ local: true });
  try {
    const { client } = await tunnel(guard, `127.0.0.1:${(early.address() as AddressInfo).port}`, true);
    client.on('error', () => {});
    client.resume();
    client.write('x');
    await once(client, 'end');
    const sent = new Promise<string>((ok) => client.write(Buffer.alloc(20_000_000), () => ok('sent')));
    assert.equal(await Promise.race([sent, new Promise<string>((ok) => setTimeout(() => ok('hung'), 3000))]), 'sent');
    client.destroy();
  } finally {
    await guard.close();
    early.close();
  }
});

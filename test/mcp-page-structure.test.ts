import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { attachDom } from '../lib/dom/sidecar.js';
import { MAX_DOM_CHARS, pageStructure } from '../lib/mcp/page-structure.js';
import type { Extraction } from '../lib/mcp/options.js';

test('pageStructure returns the snapshot and the run it belongs to', () => {
  const data = { url: 'https://example.test/', meta: { snapshotId: 'abc' } } as Extraction;
  attachDom(data, 'format: 1\n');
  assert.deepEqual(pageStructure(data), { url: 'https://example.test/', snapshotId: 'abc', dom: 'format: 1\n' });
});

test('pageStructure cuts a long snapshot at a line end and says so', () => {
  const line = '- div text="' + 'x'.repeat(90) + '"\n';
  const full = 'format: 1\n' + line.repeat(Math.ceil((MAX_DOM_CHARS * 2) / line.length));
  const data = { url: 'https://example.test/' } as Extraction;
  attachDom(data, full);
  const got = pageStructure(data);
  assert.equal(got.truncated, true);
  assert.equal(got.fullChars, full.length);
  assert.ok(got.dom!.length <= MAX_DOM_CHARS);
  assert.ok(got.dom!.endsWith('"\n'));
  assert.ok(full.startsWith(got.dom!));
});

test('pageStructure never returns more than the cap, even with a line end right after it', () => {
  const data = { url: 'u' } as Extraction;
  attachDom(data, 'x'.repeat(MAX_DOM_CHARS) + '\ntail\n');
  const got = pageStructure(data);
  assert.ok(got.dom!.length <= MAX_DOM_CHARS, `${got.dom!.length} chars`);
  assert.equal(got.truncated, true);
});

test('one line longer than the cap is cut at the cap, not back to the line before it', () => {
  const data = { url: 'u' } as Extraction;
  attachDom(data, 'format: 1\n' + 'y'.repeat(MAX_DOM_CHARS * 2) + '\n');
  const got = pageStructure(data);
  assert.equal(got.dom!.length, MAX_DOM_CHARS);
  assert.ok(got.dom!.startsWith('format: 1\ny'));
});

test('a hard cut never leaves half of a character pair', () => {
  const data = { url: 'u' } as Extraction;
  attachDom(data, 'ab\n' + '\u{1F600}'.repeat(MAX_DOM_CHARS));
  const got = pageStructure(data);
  assert.ok(got.dom!.isWellFormed());
  assert.ok(got.dom!.length <= MAX_DOM_CHARS);
});

test('pageStructure says why when the page gave no snapshot', () => {
  const failed = { url: 'https://example.test/', meta: { errors: [{ stage: 'dom', reason: 'boom' }] } } as Extraction;
  assert.deepEqual(pageStructure(failed), {
    url: 'https://example.test/',
    dom: null,
    error: 'The page structure could not be read: boom',
  });
  assert.equal(pageStructure({ url: 'u' }).error, 'The page structure could not be read.');
});

const SERVER = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'mcp-server.js');

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Structure fixture</title></head>
<body>
  <header><a href="/">Home</a><nav><a href="/pricing">Pricing</a></nav></header>
  <main><h1>Structure fixture</h1><p>Body copy.</p><button>Primary action</button></main>
  <footer><a href="/privacy">Privacy</a></footer>
</body></html>`;

let server: Server;
let origin: string;
let pageLoads = 0;
let client: Client;

const call = async (name: string, args: Record<string, unknown>) => {
  const result = (await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }> };
  return JSON.parse(result.content.map((c) => c.text).join('\n'));
};

before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/robots.txt') { res.writeHead(404); res.end(); return; }
    if (req.url === '/hop') { res.writeHead(302, { location: `http://0.0.0.0:${(server.address() as { port: number }).port}/` }); res.end(); return; }
    if (req.url === '/home') { res.writeHead(302, { location: `${origin}/` }); res.end(); return; }
    if (req.url === '/lan') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE.replace('<main>', '<main><img src="http://10.9.8.7/x.png">')); return; }
    if (req.url === '/broken') { req.socket.destroy(); return; }
    if (req.url === '/once') pageLoads++;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(PAGE);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const address = server.address();
  assert.ok(address && typeof address === 'object', 'server did not bind a port');
  origin = `http://127.0.0.1:${address.port}`;

  client = new Client({ name: 'page-structure-smoke', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER] }));
});

after(async () => {
  await client?.close();
  server?.close();
});

test('get_page_structure returns the dom.yaml of a live page', { timeout: 180_000 }, async () => {
  const result = await call('get_page_structure', { url: origin, sync: true });
  assert.match(result.dom, /^format: 1\n/);
  assert.match(result.dom, /Primary action/);
  assert.match(result.dom, /\/pricing/);
  assert.ok(result.snapshotId, 'the snapshot is not tied to its run');
});

test('a queued run hands the structure back through its job, and the job still feeds the token tools', { timeout: 180_000 }, async () => {
  const { job_id } = await call('get_page_structure', { url: origin });
  const job = await call('get_job_status', { job_id, wait_seconds: 50, include_result: true });
  assert.equal(job.status, 'completed');
  assert.match(job.result.dom, /^format: 1\n/);

  const dtcg = await call('export_dtcg', { job_id });
  assert.ok(Object.keys(dtcg).length > 0, 'the job no longer carries its extraction');
});

test('one run answers every extraction tool without loading the page again', { timeout: 180_000 }, async () => {
  const { job_id } = await call('get_page_structure', { url: `${origin}/once` });
  assert.equal((await call('get_job_status', { job_id, wait_seconds: 50 })).status, 'completed');
  const loads = pageLoads;
  assert.ok(loads > 0, 'the fixture did not count the run');

  const sections: Record<string, string> = {
    get_design_tokens: 'meta', get_color_palette: 'colors', get_typography: 'typography', get_component_styles: 'components',
    get_surfaces: 'borderRadius', get_spacing: 'spacing', get_motion: 'motion', get_brand_identity: 'favicons',
  };
  for (const [tool, key] of Object.entries(sections)) {
    const section = await call(tool, { job_id });
    assert.ok(section[key], `${tool} read no ${key} from the job`);
  }
  for (let read = 0; read < 2; read++) {
    assert.match((await call('get_page_structure', { job_id })).dom, /^format: 1\n/);
  }
  assert.equal(pageLoads, loads, 'reading a job opened the page again');
});

test('a run without structure or contrast says so instead of returning nothing', { timeout: 180_000 }, async () => {
  const { job_id } = await call('get_spacing', { url: origin });
  assert.equal((await call('get_job_status', { job_id, wait_seconds: 50 })).status, 'completed');
  for (const [name, args, expected] of [
    ['get_page_structure', { job_id }, /did not read the page structure/],
    ['get_color_palette', { job_id, wcag: true }, /did not measure contrast/],
    ['get_color_palette', { job_id, darkMode: true }, /did not read the dark theme/],
    ['get_color_palette', { job_id, mobile: true }, /did not read the mobile viewport/],
    ['get_color_palette', { job_id, url: origin }, /not both/],
  ] as const) {
    const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, expected);
  }
});

test('a crawl widens the tokens and leaves the structure the requested page\'s', { timeout: 180_000 }, async () => {
  const result = await call('get_page_structure', { url: origin, sync: true, paths: ['/pricing'] });
  assert.match(result.dom, /^format: 1\n/);
  assert.match(result.dom, new RegExp(`^url: ${origin}/?$`, 'm'));
});

test('the token tools still return no page structure', { timeout: 180_000 }, async () => {
  const tokens = await call('get_design_tokens', { url: origin, sync: true });
  assert.ok(!('dom' in tokens));
});

test('a crawl names the pages it left out, and why', { timeout: 180_000 }, async () => {
  const result = await call('get_spacing', { url: origin, sync: true, paths: ['/broken', '/hop'] });
  assert.ok(result.spacing, 'the pages that loaded are not returned');
  assert.equal(result.warnings.length, 2);
  assert.match(result.warnings.join('\n'), /Page left out: \S+\/broken: /);
  assert.match(result.warnings.join('\n'), /Page left out: \S+\/hop: The page led the browser to 0\.0\.0\.0, a local or private address/);
});

test('a private address one page asks for is named, and not blamed for another page that fails', { timeout: 180_000 }, async () => {
  const result = await call('get_spacing', { url: origin, sync: true, paths: ['/lan', '/broken'] });
  const warnings: string[] = result.warnings;
  assert.ok(warnings.some((w) => /^Not loaded: .*10\.9\.8\.7/.test(w)), warnings.join('\n'));
  const broken = warnings.find((w) => w.includes('/broken'));
  assert.match(broken ?? '', /closed the connection/);
  assert.doesNotMatch(broken ?? '', /10\.9\.8\.7/);
});

test('a page that redirects to a private address is refused, not returned', { timeout: 180_000 }, async () => {
  const result = (await client.callTool({ name: 'get_page_structure', arguments: { url: `${origin}/hop`, sync: true } })) as { isError?: boolean; content: Array<{ text: string }> };
  const text = result.content.map((c) => c.text).join('\n');
  assert.equal(result.isError, true);
  assert.match(text, /led the browser to 0\.0\.0\.0, a local or private address/);
  assert.doesNotMatch(text, /Primary action/);
});

test('a public page that redirects to this machine is refused, not returned', { timeout: 180_000 }, async () => {
  const preload = `data:text/javascript,${encodeURIComponent("import dns from 'node:dns/promises';import { syncBuiltinESMExports } from 'node:module';const real = dns.lookup;dns.lookup = async (host, options) => host === 'localhost' ? [{ address: '93.184.216.34', family: 4 }] : real(host, options);syncBuiltinESMExports();")}`;
  const publicView = new Client({ name: 'loopback-hop', version: '1' });
  await publicView.connect(new StdioClientTransport({ command: process.execPath, args: ['--import', preload, SERVER] }));
  try {
    const url = `${origin.replace('127.0.0.1', 'localhost')}/home`;
    const result = (await publicView.callTool({ name: 'get_page_structure', arguments: { url, sync: true } })) as { isError?: boolean; content: Array<{ text: string }> };
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /led the browser to localhost, a local or private address/);
    assert.doesNotMatch(result.content[0].text, /Primary action/);
  } finally {
    await publicView.close();
  }
});

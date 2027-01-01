import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { attachDom } from '../lib/dom/sidecar.js';
import { domFileNamer, isUnder, readStructures, structureLine, type StructureRead, type StructureRun } from '../lib/dom/pages.js';
import type { BrandingResult } from '../lib/types.js';

test('each page gets its own file, under its own host', () => {
  const fileFor = domFileNamer();
  assert.deepEqual([
    'https://www.example.com/start', 'https://example.com/pricing', 'https://example.com/a/b?tab=1',
    'https://docs.example.com', 'https://docs.example.com/Pricing', 'https://example.com/', 'https://example.com/PRICING',
  ].map(fileFor), [
    'example.com/dom.yaml', 'example.com/dom-pricing.yaml', 'example.com/dom-a-b-tab-1.yaml',
    'docs.example.com/dom.yaml', 'docs.example.com/dom-Pricing.yaml', 'example.com/dom-2.yaml', 'example.com/dom-PRICING-2.yaml',
  ]);
});

test('an address covers itself and what is below it', () => {
  assert.ok(isUnder('https://example.com/a', 'https://www.example.com'));
  assert.ok(isUnder('https://example.com/docs/a', 'https://example.com/docs/'));
  assert.ok(isUnder('https://example.com/docs/a', 'https://example.com/docs/index.html'));
  assert.ok(!isUnder('https://example.com/docs-old', 'https://example.com/docs'));
  assert.ok(!isUnder('https://docs.example.com/', 'https://example.com'));
  assert.ok(!isUnder('http://localhost:4000/', 'http://localhost:3000'));
});

const SITE: Record<string, string[]> = {
  'https://example.com/': ['https://example.com/a', 'https://example.com/b', 'https://example.com/gone', 'https://docs.example.com/x', 'https://other.com/'],
  'https://example.com/a': ['https://example.com/', 'https://example.com/a/deep', 'https://example.com/b/'],
  'https://example.com/a/deep': ['https://example.com/a/deep/deeper'],
  'https://docs.example.com/': ['https://docs.example.com/x', 'https://docs.example.com/y'],
};

async function crawl(named: string[], options: Partial<StructureRun> = {}) {
  const pages: StructureRead[] = [];
  let running = 0;
  let most = 0;
  const run = await readStructures(named, {
    depth: 0, maxPages: 50, onPage: (p) => pages.push(p),
    read: async (url) => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, Math.random() * 8));
      running--;
      if (url.endsWith('/gone')) throw new Error('boom\nstack');
      const page = { url: new URL(url).href, _discoveredLinks: SITE[new URL(url).href] } as BrandingResult;
      attachDom(page, 'format: 1\ndom:\n  - p\n');
      return page;
    },
    ...options,
  });
  return { ...run, most, all: pages, urls: pages.map((p) => p.url).sort() };
}

test('named pages are read without following links, four at a time, and one failure leaves the rest', async () => {
  const many = Array.from({ length: 9 }, (_, i) => `https://example.com/${i}`);
  const run = await crawl([...many, 'https://example.com/gone', 'https://www.example.com/1/']);
  assert.equal(run.most, 4);
  assert.deepEqual(run.urls, [...many, 'https://example.com/gone']);
  assert.equal(structureLine(run.all.find((p) => p.error)!), '! https://example.com/gone was not read: boom');
});

test('depth counts clicks, and a link out of the named addresses is not followed', async () => {
  const one = ['https://example.com/', 'https://example.com/a', 'https://example.com/b', 'https://example.com/gone'];
  assert.deepEqual((await crawl(['https://example.com'], { depth: 1 })).urls, one);
  assert.deepEqual((await crawl(['https://example.com'], { depth: 2 })).urls, [...one, 'https://example.com/a/deep'].sort());
  assert.deepEqual((await crawl(['https://example.com/a'], { depth: 5 })).urls, ['https://example.com/a', 'https://example.com/a/deep', 'https://example.com/a/deep/deeper']);
});

test('the page limit is shared by the named sites, and what was left is counted', async () => {
  const run = await crawl(['https://example.com', 'https://docs.example.com'], { depth: 1, maxPages: 4 });
  assert.deepEqual(run.urls, ['https://docs.example.com/', 'https://docs.example.com/x', 'https://example.com/', 'https://example.com/a']);
  assert.equal(run.unread, 3);
});

test('a crawl stops when the site refuses a page, and a first page that fails is the error of the run', async () => {
  const refuse = Object.assign(new Error('refused'), { code: 'PAGE_BLOCKED' });
  const read: StructureRun['read'] = async (url, named) => { if (!named) throw refuse; return { url, _discoveredLinks: SITE['https://example.com/'] } as BrandingResult; };
  const run = await crawl(['https://example.com/'], { depth: 2, parallel: 1, read });
  assert.equal(run.blocked, true);
  assert.deepEqual([run.pages, run.failed], [1, 1]);
  await assert.rejects(crawl(['https://example.com/gone', 'https://example.com/a']), /boom/);
});

test('the line of a page tells its size, and that it was cut or is an error page', () => {
  const page = { url: 'u', file: 'x/dom.yaml', ms: 2400, yaml: 'format: 1\nmeta:\n  truncated: true\ndom:\n  - a\n  - b\n', meta: { errorPage: true } } as never;
  assert.equal(structureLine(page), '💾 DOM saved (--dom): output/x/dom.yaml  2 lines, 2.4 s  ! looks like an error page, cut at 6000 elements');
});

const PAGE = (name: string) => `<!doctype html><html><head><title>${name}</title><style>
  @keyframes in { from { opacity: 0 } to { opacity: 1 } } .fade { animation: in 20s both } .tall { height: 2500px } .phone { display: none } @media (max-width: 600px) { .phone { display: block } }</style></head><body>
  <a href="/team">Team</a><a href="https://elsewhere.test/">Out</a>
  <h1>${name} heading with enough words around it to count as a page that has content for its readers</h1>
  <p class="phone">Phone only</p><p class="fade">Faded ${name}</p><div class="tall">Space</div><div id="end">End</div>
  <script>
    new IntersectionObserver((e, o) => { if (!e[0].isIntersecting) return; o.disconnect();
      fetch('/late').then(r => r.text()).then(t => { document.getElementById('end').innerHTML = '<p>' + t + '</p>'; }); }).observe(document.getElementById('end'));
  </script></body></html>`;

test('--dom with paths and --crawl saves each page with its faded and lazy content, and no design', { timeout: 120_000 }, async () => {
  const server = createServer((req, res) => {
    if (req.url === '/late') { setTimeout(() => res.end('Lazy words'), 600); return; }
    if (req.url === '/sitemap.xml') { res.end(`<urlset><url><loc>http://${req.headers.host}/hidden</loc></url></urlset>`); return; }
    if (req.url === '/broken') { req.socket.destroy(); return; }
    res.setHeader('content-type', 'text/html');
    res.end(PAGE(req.url === '/' ? 'Home' : req.url === '/team' ? 'Team' : 'Pricing'));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const cwd = mkdtempSync(join(tmpdir(), 'dembrandt-dom-'));
  try {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const run = (...args: string[]) => promisify(execFile)('node', [fileURLToPath(new URL('../index.js', import.meta.url)), origin, '--dom', ...args], { cwd, timeout: 110_000 });
    const { stdout } = await run( '/pricing', '/broken', '--crawl', '9', '--depth', '2');
    for (const [file, name] of [['dom.yaml', 'Home'], ['dom-pricing.yaml', 'Pricing'], ['dom-team.yaml', 'Team']]) {
      const yaml = readFileSync(join(cwd, 'output/127.0.0.1', file), 'utf8');
      for (const words of [`${name} heading`, `Faded ${name}`, 'Lazy words']) assert.ok(yaml.includes(words), `${file}: ${words}\n${yaml}`);
      assert.ok(stdout.includes(`DOM saved (--dom): output/127.0.0.1/${file}`), stdout);
    }
    assert.match(stdout, /3 pages in .*, 1 not read/);
    assert.match(stdout, /\/broken was not read/);
    assert.ok(!existsSync(join(cwd, 'output/127.0.0.1/dom-broken.yaml')));
    assert.ok(!stdout.includes('Analysis summary'), stdout);

    await run('--mobile', '--screenshot', 'shot.png');
    const phone = readFileSync(join(cwd, 'output/127.0.0.1/dom.mobile.yaml'), 'utf8');
    assert.ok(phone.includes('Phone only') && phone.includes('width: 390'), phone);
    assert.ok(!readFileSync(join(cwd, 'output/127.0.0.1/dom.yaml'), 'utf8').includes('Phone only'));
    assert.ok(existsSync(join(cwd, 'shot.png')));

    const fromSitemap = (await run('--sitemap')).stdout;
    assert.match(fromSitemap, /dom-hidden\.yaml[^]*2 pages in/);
  } finally {
    server.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

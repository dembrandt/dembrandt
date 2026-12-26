import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { extractBranding } from '../lib/extractors/index.js';

const spinner = { text: '', start() { return this; }, stop() { return this; }, succeed() { return this; }, fail() { return this; }, warn() { return this; }, info() { return this; } };
const PAGE = `<!doctype html><title>x</title>
<style>body{margin:0;background:#fff}@media (prefers-color-scheme:dark){body{background:#101010}}
#panel{position:fixed;inset:0;background:#f00}</style>
<nav><button aria-haspopup="true" aria-expanded="false" onclick="panel.hidden=false;fetch('/opened')">Products</button></nav>
<main style="height:600px">${'<p>Enough text to count as content.</p>'.repeat(5)}</main><div id="panel" hidden>Menu</div>`;
const SMOOTH = `<!doctype html><title>x</title><style>html{scroll-behavior:smooth}body{margin:0;background:#fff}</style><div style="height:900px;background:#0a0"></div>
<main style="height:9000px;background:#fff">${'<p>Enough text to count as content.</p>'.repeat(5)}</main><div id="end">End</div>
<script>new IntersectionObserver(([e]) => e.isIntersecting && fetch('/seen')).observe(document.getElementById('end'))</script>`;
const dir = mkdtempSync(join(tmpdir(), 'shot-'));
let opened = 0;
let seen = 0;
let server: Server;
let browser: Browser;

before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/opened') opened++;
    if (req.url === '/seen') seen++;
    const broken = req.url === '/broken' ? '<script>DOMTokenList.prototype.add = () => { throw new Error("no"); }</script>' : '';
    res.writeHead(200, { 'content-type': 'text/html' }).end(req.url === '/smooth' ? SMOOTH : PAGE + broken);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.closeAllConnections(); server?.close(); rmSync(dir, { recursive: true, force: true }); });

async function cornerPixel(path: string, y?: number): Promise<number[]> {
  const page = await browser.newPage();
  try {
    return await page.evaluate(async ([src, top]) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      return [...ctx.getImageData(img.width - 5, top ?? img.height - 5, 1, 1).data].slice(0, 3);
    }, [`data:image/png;base64,${readFileSync(path).toString('base64')}`, y] as const);
  } finally { await page.close(); }
}

for (const [name, darkMode, expected] of [['light', false, [255, 255, 255]], ['dark', true, [16, 16, 16]]] as const) {
  test(`the ${name} screenshot shows the page before its menus are opened`, { timeout: 180_000 }, async () => {
    const path = join(dir, `${name}.png`);
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    opened = 0;
    await extractBranding(url, spinner, browser, { navigationTimeout: 90000, darkMode, screenshotPath: path });
    assert.ok(opened > 0, 'the menu was opened during the run');
    assert.deepEqual(await cornerPixel(path), expected);
  });
}

test('a page that cannot switch to dark still gets its screenshot', { timeout: 180_000 }, async () => {
  const path = join(dir, 'broken.png');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/broken`;
  const result = await extractBranding(url, spinner, browser, { navigationTimeout: 90000, darkMode: true, screenshotPath: path });
  assert.ok(result.meta.degraded?.includes('dark-mode'), 'the switch failed');
  assert.deepEqual(await cornerPixel(path), [255, 255, 255]);
});

test('a page with smooth scrolling is read to its end and pictured from its top', { timeout: 180_000 }, async () => {
  const path = join(dir, 'smooth.png');
  await extractBranding(`http://127.0.0.1:${(server.address() as AddressInfo).port}/smooth`, spinner, browser, { navigationTimeout: 90000, screenshotPath: path });
  assert.ok(seen > 0, 'the end of the page came into view');
  assert.deepEqual(await cornerPixel(path, 5), [0, 170, 0]);
});

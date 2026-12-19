import assert from 'node:assert/strict';
import { test } from 'node:test';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { parseCssColor } from '../lib/color-parse.js';
import { computeFindings } from '../lib/findings.js';
import { checkConformance } from '../lib/token-conformance.js';
import { generateDesignMd } from '../lib/formatters/markdown.js';
import { generateTailwindTheme } from '../lib/formatters/tailwind.js';
import { buildHTML, getLogoImageUrl } from '../lib/formatters/brand-guide.js';
import { generateConformanceMd } from '../lib/formatters/conformance-md.js';
import { generatePDF } from '../lib/formatters/pdf.js';

const N = 60_000;
const ZEROS = '0'.repeat(N);
const styled = (size: string) => ({ url: 'https://x.test/', typography: { styles: [{ context: 'body', family: 'Inter', size, weight: 400 }] } }) as never;
const CASES: Record<string, () => unknown> = {
  'a colour number': () => parseCssColor(`rgb(${ZEROS}x, 0, 0)`),
  'a colour hue': () => parseCssColor(`hsl(${ZEROS}x, 0%, 0%)`),
  'a colour function full of spaces': () => parseCssColor(`rgb(${' '.repeat(N)}`),
  'a finding size': () => computeFindings(styled(ZEROS)),
  'a token check size': () => checkConformance(styled(ZEROS), []),
  'a DESIGN.md size': () => generateDesignMd(styled(`${ZEROS}x`)),
  'a DESIGN.md padding': () => generateDesignMd({ url: 'https://x.test/', components: { buttons: [{ states: { default: { backgroundColor: '#000000', padding: `${ZEROS}x` } } }] } } as never),
  'a Tailwind size': () => generateTailwindTheme(styled(`${ZEROS}x`)),
  'a Tailwind shadow': () => generateTailwindTheme({ url: 'https://x.test/', shadows: [{ shadow: 'a('.repeat(N / 2), count: 1 }] } as never),
  'a logo address': () => getLogoImageUrl({ logo: { url: `https://x.test/${'.svg?'.repeat(N / 5)}\n` } }),
};
for (const [name, run] of Object.entries(CASES)) {
  test(`${name} of ${N} characters is read in linear time`, () => {
    const start = performance.now();
    run();
    assert.ok(performance.now() - start < 400, `${Math.round(performance.now() - start)}ms`);
  });
}

test('numbers keep every form CSS allows', () => {
  for (const [css, r] of [['rgb(255 0 0)', 255], ['rgb(255. 0 0)', 255], ['rgb(.5e1 0 0)', 5], ['rgb( 1e2 , 0 , 0 )', 100], ['rgb(+20.5% 0 0)', 52]] as const) {
    assert.equal(Math.round(parseCssColor(css)?.r ?? -1), r, css);
  }
  assert.equal(parseCssColor('rgb(1.2.3 0 0)'), null);
});

test('a token name cannot break out of its table cell', () => {
  const report = checkConformance(
    { url: 'https://x.test/', colors: { palette: [{ color: '#ff0000', normalized: '#ff0000' }] } } as never,
    [{ name: 'a\\|b\n| c', kind: 'color', value: '#f00008', source: 't' }]);
  const row = generateConformanceMd(report).split('\n').find((l) => l.startsWith('| Colour | `'));
  assert.ok(row?.includes('`a\\\\\\|b \\| c`'), row);
});

const hostile = (port: number) => ({
  url: 'https://x.test/', colors: { palette: [], semantic: {} }, spacing: {}, components: {},
  typography: { sources: { googleFonts: ['Inter'] }, styles: [{ context: 'body', family: 'Inter', size: '16px', weight: 400, fallbacks: `serif;background:url(http://127.0.0.1:${port}/leak)` }] },
}) as never;

test('a font name cannot add a declaration to the brand guide', () => {
  const html = buildHTML(hostile(1));
  const styles = [...html.matchAll(/style="(font-family:[^"]*)"/g)].map((m) => m[1].replaceAll('&#39;', "'"));
  assert.ok(styles.length > 0);
  assert.ok(styles.every((s) => !/;|url\(/.test(s)), styles.join('\n'));
  assert.ok(styles[0].startsWith('font-family:Inter,'), styles[0]);
});

test('font names keep letters of every script', () => {
  for (const name of ['मंगल', 'ฟอนต์ไทย', '微软雅黑', 'Cafe\u0301']) {
    const html = buildHTML({ url: 'https://x.test/', colors: { palette: [], semantic: {} }, spacing: {}, components: {}, typography: { sources: { googleFonts: ['Inter'] }, styles: [{ context: 'body', family: 'Inter', size: '16px', weight: 400, fallbacks: name }] } } as never);
    assert.ok(html.includes(`&#39;${name}&#39;`), name);
  }
});

test('the PDF page reaches nothing but Google Fonts', async () => {
  const hits: string[] = [];
  const server = http.createServer((req, res) => { hits.push(req.url ?? ''); res.end(); });
  server.on('upgrade', (req, socket) => { hits.push(req.url ?? ''); socket.destroy(); });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  const dir = mkdtempSync(join(tmpdir(), 'pdf-'));
  const browser = await chromium.launch();
  const asked: string[] = [];
  const real = browser.newPage.bind(browser);
  browser.newPage = async (...args) => {
    const page = await real(...args);
    const set = page.setContent.bind(page);
    page.on('requestfinished', (r) => asked.push(r.url()));
    page.setContent = (html, o) => set(html.replace('</body>', `<img src="http://127.0.0.1:${port}/img"><iframe src="http://127.0.0.1:${port}/frame"></iframe><script>new WebSocket('ws://127.0.0.1:${port}/ws')</script></body>`), o);
    return page;
  };
  try {
    await generatePDF(hostile(port), join(dir, 'a.pdf'), browser);
    assert.deepEqual(hits, []);
    assert.ok(asked.every((u) => /^(data:|https:\/\/fonts\.(googleapis|gstatic)\.com\/)/.test(u)), asked.join('\n'));
  } finally {
    await browser.close();
    server.close();
    rmSync(dir, { recursive: true });
  }
});

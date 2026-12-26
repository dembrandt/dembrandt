import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { extractCards, extractNavigation } from '../lib/extractors/surfaces.js';
import { measureComponentStates } from '../lib/extractors/component-states.js';

let browser: Browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

const card = (title: string) => `<a class="card" href="#${title}"><div class="in"><h3>${title}</h3><p>A longer line of text about this one.</p><span class="chip">New</span></div></a>`;
const PAGE = `<!doctype html><style>
  body{margin:0;background:#fff;font:16px Arial;color:#222}
  header{position:sticky;top:0;height:64px;background:#101820;border-bottom:1px solid #445566;display:flex;gap:24px;align-items:center}
  header a{color:#ddeeff;font-size:14px;font-weight:500;text-decoration:none} header a:hover{color:#ffcc00}
  header a[aria-current]{color:#fff;font-weight:700;border-bottom:3px solid #ffcc00}
  .grid{display:grid;grid-template-columns:repeat(3,300px);gap:20px;margin:40px}
  .card{display:block;color:inherit;text-decoration:none;background:#f4f6f8;border:1px solid #d0d7de;border-radius:12px} .card:hover{background:#e2e8ee}
  .in{padding:24px} h3{font-size:20px;font-weight:600;color:#111;margin:0} .chip{display:block;width:170px;height:80px;background:#ddd}
  aside{position:absolute;left:0;top:500px;width:240px;height:400px} aside a{display:block;height:20px;margin-bottom:12px;color:#334455}
  .panel{background:#eee;width:400px;height:200px} footer{background:#223344;color:#fff;padding:40px;margin-top:600px} footer a{color:#aabbcc}
</style>
<header><a href="/">Home</a><a href="/docs" aria-current="page">Docs</a><a href="/pricing">Pricing</a><a href="/blog">Blog</a></header>
<main><div class="grid">${['One', 'Two', 'Three', 'Four'].map(card).join('')}</div><div class="panel"><p>A single panel is not a card.</p></div></main>
<aside><a href="#1">Install</a><a href="#2">Configure</a><a href="#3">Deploy</a><a href="#4">Upgrade</a></aside>
<footer><a href="/a">About</a> <a href="/b">Careers</a></footer>`;

async function measured(html: string) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.setContent(html);
  const [cards, navigation] = [await extractCards(page), await extractNavigation(page)];
  await measureComponentStates(page, { buttons: [], inputs: {}, links: [], badges: {}, cards, navigation });
  await page.close();
  return { cards, navigation };
}

test('repeated boxes are read as one card with its type, grid and hover', { timeout: 60_000 }, async () => {
  const { cards } = await measured(PAGE);
  assert.equal(cards.length, 1, JSON.stringify(cards));
  const [found] = cards;
  assert.deepEqual([found.count, found.columns, found.gap, found.text, found.isLink], [4, 3, '20px', 'One', true]);
  assert.deepEqual(found.states.default, { backgroundColor: 'rgb(244, 246, 248)', border: '1px solid rgb(208, 215, 222)', boxShadow: 'none', borderRadius: '12px', padding: '24px', color: 'rgb(17, 17, 17)' });
  assert.deepEqual([found.title?.fontSize, found.title?.fontWeight, found.body?.fontSize], ['20px', '600', '16px']);
  assert.equal(found.states.hover?.backgroundColor, 'rgb(226, 232, 238)');
});

test('the header, the side menu and the footer are read with their links', { timeout: 60_000 }, async () => {
  const { navigation } = await measured(PAGE);
  assert.deepEqual(navigation.map((n) => n.region), ['header', 'sidebar', 'footer']);
  const [header, sidebar, footer] = navigation;
  assert.deepEqual([header.box.height, header.backgroundColor, header.border, header.position, header.gap, header.links],
    [65, 'rgb(16, 24, 32)', '1px solid rgb(68, 85, 102)', 'sticky', '24px', 4]);
  assert.equal(header.states.default.color, 'rgb(221, 238, 255)');
  assert.equal(header.states.hover?.color, 'rgb(255, 204, 0)');
  assert.deepEqual([header.current?.fontWeight, header.current?.border], ['700', '3px solid rgb(255, 204, 0)']);
  assert.deepEqual([sidebar.gap, sidebar.states.default.color], ['12px', 'rgb(51, 68, 85)']);
  assert.deepEqual([footer.backgroundColor, footer.states.default.color], ['rgb(34, 51, 68)', 'rgb(170, 187, 204)']);
});

test('a header of two bars has the colour behind its links', { timeout: 60_000 }, async () => {
  const { navigation } = await measured(`<body style="margin:0"><header><div style="background:#1d70b8;height:60px">Brand</div>
    <nav style="background:#f4f8fb;height:60px"><a href="/a">Styles</a> <a href="/b">Components</a></nav></header>`);
  assert.equal(navigation[0].backgroundColor, 'rgb(244, 248, 251)');
});

test('a page without cards or navigation has none', { timeout: 60_000 }, async () => {
  assert.deepEqual(await measured('<main><h1>Hello</h1><p>Only text on this page.</p></main>'), { cards: [], navigation: [] });
});

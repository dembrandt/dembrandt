import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { extractCards, extractNavigation } from '../lib/extractors/surfaces.js';
import { extractWcagPairs } from '../lib/extractors/colors.js';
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

const row = (item: (n: number) => string) => `<div style="display:grid;grid-template-columns:repeat(3,300px);gap:20px">${[1, 2, 3].map(item).join('')}</div>`;

test('a very long menu is still read', { timeout: 60_000 }, async () => {
  const { navigation } = await measured(`<body style="margin:0"><nav style="width:240px">${Array.from({ length: 700 }, (_, i) => `<a href="/${i}" style="display:block;height:20px;margin-bottom:4px">Item ${i}</a>`).join('')}</nav>`);
  assert.deepEqual([navigation[0]?.region, navigation[0]?.links, navigation[0]?.gap], ['sidebar', 700, '4px']);
});

test('a painted gradient is reported instead of the color behind it', { timeout: 60_000 }, async () => {
  const { cards, navigation } = await measured(`<body style="margin:0"><header style="height:60px;background:linear-gradient(#712cf9,#7735f9)"><a href="/a" style="color:#fff">Docs</a> <a href="/b" style="color:#fff">Blog</a></header>
    ${row((n) => `<div style="padding:20px;background:linear-gradient(#eee,#ddd)"><p>Card number ${n} with text</p></div>`)}`);
  assert.equal(navigation[0].backgroundColor, null);
  assert.match(navigation[0].backgroundImage ?? '', /^linear-gradient/);
  assert.match(cards[0]?.states.default.backgroundImage ?? '', /^linear-gradient/);
});

test('the title of a card is read from the link inside the heading', { timeout: 60_000 }, async () => {
  const { cards } = await measured(row((n) => `<div style="border:1px solid #ccc;padding:20px"><h3 style="color:#212b32"><a href="/${n}" style="color:#005eb8;font-size:19px">Title ${n}</a></h3><p>Some longer text here.</p></div>`));
  assert.deepEqual([cards[0].title?.color, cards[0].title?.fontSize], ['rgb(0, 94, 184)', '19px']);
});

test('stacked cards far apart have no gap, and an underline is not a whole-card link', { timeout: 60_000 }, async () => {
  const { cards } = await measured(`<style>.c{width:400px;height:80px;padding:20px;border:1px solid #ccc} a{position:relative} a::after{content:"";position:absolute;left:0;bottom:0;height:1px;width:100%;background:red}</style>
    ${[1, 2].map((n) => `<div class="c"><a href="/${n}">Read about number ${n}</a></div><p style="height:300px">Between</p>`).join('')}`);
  assert.deepEqual([cards[0].count, cards[0].gap, cards[0].isLink], [2, null, false]);
});

test('the open page is found by its class and never in a hidden link or the logo', { timeout: 60_000 }, async () => {
  const bar = (inside: string) => measured(`<body style="margin:0"><header style="height:60px">${inside}<a href="/b">Blog</a> <a href="/c">Shop</a></header>`).then(({ navigation }) => navigation[0].current);
  assert.equal(await bar('<a href="/x" aria-current="page" style="display:none">Hidden</a>'), null);
  assert.equal(await bar('<a href="/" aria-current="page"><svg width="9" height="9"></svg>Brand</a>'), null);
  assert.equal((await bar('<li class="menu-item menu-item-selected" style="background:#e6f4ff"><a href="/d" style="color:#1677ff">Docs</a></li>'))?.backgroundColor, 'rgb(230, 244, 255)');
});

test('a page cannot put text or control codes where a measurement belongs', { timeout: 60_000 }, async () => {
  const page = await browser.newPage();
  await page.setContent(`<header style="height:60px"><a href="/a">One</a> <a href="/b">Two</a></header><script>Math.round = () => '\x1b[31mrun this'</script>`);
  const [header] = await extractNavigation(page);
  await page.close();
  assert.deepEqual(header.box, { width: 0, height: 0 });
  assert.doesNotMatch(JSON.stringify(header), /\\u001b/);
});

test('contrast is left out where the background or the text cannot be seen', { timeout: 60_000 }, async () => {
  const page = await browser.newPage();
  await page.setContent(`<body style="background:#fff;color:#000"><p>Plain text</p><div style="background:linear-gradient(#303,#f0f)"><p style="color:#fcfcfc">On a gradient</p></div>
    <div style="opacity:0"><p style="color:#e5a000">Faded out</p></div><a style="position:absolute;left:-999px;color:#e6e6e6">Skip</a>`);
  const pairs = await extractWcagPairs(page);
  await page.close();
  assert.deepEqual(pairs.map(({ fg, bg }) => [fg, bg]), [['#000000', '#ffffff']]);
});

test('a faint gradient, a corner picture and an underline do not hide the contrast', { timeout: 60_000 }, async () => {
  const contrast = async (html: string) => {
    const page = await browser.newPage();
    await page.setContent(html);
    const pairs = await extractWcagPairs(page);
    await page.close();
    return pairs.map(({ fg, bg }) => `${fg} ${bg}`);
  };
  assert.deepEqual(await contrast('<body style="color:#fff;background:#0a141e"><p>Text</p>'), ['#ffffff #0a141e']);
  assert.deepEqual(await contrast('<body style="color:#000"><p style="background:rgba(0,0,0,.5)">Text</p>'), ['#000000 #808080']);
  assert.deepEqual(await contrast('<body style="color:#000"><div style="background:rgba(0,0,255,.5)"><p style="background:rgba(255,0,0,.5)">Text</p></div>'), ['#000000 #bf4080']);
  assert.deepEqual(await contrast('<body style="color:#fff"><div style="background:#c8c8c8"><p style="background:#0a141e">Text</p></div>'), ['#ffffff #0a141e']);
  assert.deepEqual(await contrast('<body style="color:#000"><p style="background:rgba(1,2,3,0)">Text</p>'), ['#000000 #ffffff']);
  assert.deepEqual(await contrast('<body style="color:#000;background-image:linear-gradient(#fff,#f8f8ff)"><p>Text</p>'), ['#000000 #f8f8ff']);
  assert.deepEqual(await contrast('<body style="color:#aaa;background:linear-gradient(#dfeaff,#fff)"><p>Text</p>'), ['#aaaaaa #dfeaff']);
  assert.deepEqual(await contrast('<body style="color:#fff"><a style="background:#0055ff linear-gradient(#ffffff20,transparent)">Text</a>'), ['#ffffff #206aff']);
  assert.deepEqual(await contrast('<body style="color:#000;background:#eee url(data:,x)"><p>Text</p>'), ['#000000 #eeeeee']);
  assert.deepEqual(await contrast('<body style="color:#000"><div style="background:#fff url(data:,x) no-repeat right top"><p>Text</p></div>'), ['#000000 #ffffff']);
  assert.deepEqual(await contrast('<body><a style="color:#aaa;background:linear-gradient(#f00,#00f) 0 100%/100% 1px no-repeat">Text</a>'), ['#aaaaaa #ffffff']);
});

test('a logo or a bullet drawn as a background is not the surface', { timeout: 60_000 }, async () => {
  const { navigation } = await measured('<body style="margin:0"><header style="height:60px;background:#003366 url(data:,x) no-repeat"><a href="/a">One</a> <a href="/b">Two</a></header>');
  assert.deepEqual([navigation[0].backgroundColor, navigation[0].backgroundImage], ['rgb(0, 51, 102)', undefined]);
});

test('a gradient drawn in a pseudo-element is the surface of the header', { timeout: 60_000 }, async () => {
  const { navigation } = await measured('<style>header{position:relative;height:60px} header::after{content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(#712cf9,#200050)}</style><body style="margin:0"><header><a href="/a">One</a> <a href="/b">Two</a></header>');
  assert.match(navigation[0].backgroundImage ?? '', /^linear-gradient/);
});

test('a pseudo-element that is not drawn does not count as the background', { timeout: 60_000 }, async () => {
  const pairs = async (css: string) => {
    const page = await browser.newPage();
    let ungraded = 0;
    await page.setContent(`<style>p{position:relative;color:#222;background:#fff} p::before{content:"";position:absolute;inset:0;background:linear-gradient(#53f,#64f);${css}}</style><p>Some text</p>`);
    const found = await extractWcagPairs(page, (texts) => { ungraded = texts; });
    await page.close();
    return [...found.map(({ fg, bg }) => `${fg} ${bg}`), ungraded];
  };
  for (const css of ['transform:scaleX(0)', 'transform:translateX(-100%)', 'visibility:hidden', 'padding:1px;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0)', 'clip-path:inset(0 100% 0 0)']) {
    assert.deepEqual(await pairs(css), ['#222222 #ffffff', 0], css);
  }
  assert.deepEqual(await pairs('background:linear-gradient(#000,#fff)'), [1]);
});

test('a header of icon buttons on a phone is read', { timeout: 60_000 }, async () => {
  const { navigation } = await measured('<body style="margin:0"><header style="height:64px;background:#123456"><a href="/" aria-label="Home"><svg width="24" height="24"></svg></a><button aria-label="Open menu"><svg width="24" height="24"></svg></button></header><main>Text</main>');
  assert.deepEqual(navigation.map(({ region, box, backgroundColor, links }) => [region, box.height, backgroundColor, links]), [['header', 64, 'rgb(18, 52, 86)', 0]]);
  assert.deepEqual(navigation[0].states, { default: {} });
});

test('the menu link to the page itself is the current one', { timeout: 60_000 }, async () => {
  const current = async (address: string, html: string) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: html }));
    await page.goto('http://docs.test' + address);
    const [bar] = await extractNavigation(page);
    const label = await page.evaluate((color) => [...document.querySelectorAll('a')].find((a) => getComputedStyle(a).color === color)?.textContent ?? null, bar.current?.color ?? '');
    await page.close();
    return label;
  };
  const menu = (...links: [string, string, string?][]) => links.map(([href, label, more], i) => `<a style="display:inline-block;height:60px;color:rgb(${i + 1},0,0)" href="${href}" ${more ?? ''}>${label}</a>`).join(' ');
  const header = (...links: [string, string, string?][]) => `<body style="margin:0"><header style="height:64px">${menu(...links)}</header>`;
  assert.equal(await current('/docs/b', `<aside style="width:240px;height:400px">${menu(['/docs/a', 'Alpha'], ['/docs/b/', 'Beta'], ['/docs/b#part', 'Part'], ['/docs/b?x=1', 'Query'], ['/docs/c', 'Gamma'])}</aside>`), 'Beta');
  assert.equal(await current('/pricing', header(['/', 'Acme'], ['#', 'Products'], ['', 'More'], ['/docs', 'Docs'])), null);
  assert.equal(await current('/pricing', header(['/', 'Acme'], ['/pricing', 'Pricing'], ['/docs', 'Docs'])), 'Pricing');
  assert.equal(await current('/en/about', header(['/en', 'Acme'], ['/en/about', 'English'], ['/en/company', 'Company', 'class="active"'])), 'Company');
  assert.equal(await current('/en/about', header(['/en', 'Acme'], ['/en/about', 'EN'], ['/fi/about', 'FI'])), null);
  assert.equal(await current('/en/about', header(['/en', 'Acme'], ['/en/about', 'English'], ['/fi/about', 'Suomi'])), null);
  assert.equal(await current('/about', header(['/', 'Acme'], ['/about', 'English'], ['/fi/about', 'Suomi'])), null);
  assert.equal(await current('/zh-hant', header(['/sale', 'Winter sale'], ['/zh-hant', 'Acme'], ['/zh-hant/docs', 'Docs'])), null);
  assert.equal(await current('/en', header(['/en', 'Acme'], ['/en/docs', 'Docs'])), null);
  assert.equal(await current('/en', header(['#main', 'Skip'], ['/sale', 'Winter sale'], ['/en', 'Acme'], ['/en/docs', 'Docs'])), null);
  assert.equal(await current('/app/#/users', header(['/', 'Acme'], ['/app/', 'Start'], ['#/users', 'Users'])), null);
});

test('a phone header is not given the look of a closed drawer or a hidden skip link', { timeout: 60_000 }, async () => {
  const icons = '<a href="/" aria-label="Home"><svg width="24" height="24"></svg></a><button aria-label="Open menu"><svg width="24" height="24"></svg></button>';
  const header = async (inside: string) => (await measured(`<body style="margin:0"><header style="height:64px;background:#101820">${icons}${inside}</header>`)).navigation[0];
  for (const closed of ['visibility:hidden', 'opacity:0', 'top:100%', 'transform:translateX(-100%)']) {
    assert.equal((await header(`<div style="position:fixed;top:0;left:0;width:100%;height:100%;background:#fff;${closed}"></div>`)).backgroundColor, 'rgb(16, 24, 32)', closed);
  }
  for (const box of ['position:absolute;top:-200px', 'position:absolute;width:1px;height:1px;overflow:hidden']) {
    const { links, states } = await header(`<div style="${box}"><a href="#main">Skip to content</a></div>`);
    assert.deepEqual([links, states], [0, { default: {} }], box);
  }
});

test('a contrast pair keeps the direction most of its text has', { timeout: 60_000 }, async () => {
  const page = await browser.newPage();
  await page.setContent(`<div style="background:#123456;color:#fff"><p style="font-size:13px">One</p><p style="font-size:13px">Two</p><p style="font-size:14px">Three</p><p style="font-size:14px">Four</p></div>${'<p style="color:#123456;font-size:16px">Dark</p>'.repeat(3)}`);
  const pairs = await extractWcagPairs(page);
  await page.close();
  assert.deepEqual(pairs.map(({ fg, bg, count }) => [fg, bg, count]), [['#ffffff', '#123456', 7]]);
});

test('a footer keeps the fill of a floated box that overflows it', { timeout: 60_000 }, async () => {
  const { navigation } = await measured('<body style="margin:0"><main style="height:900px">Text</main><footer style="height:0"><div style="float:left;width:100%;background:#0a2540"><a href="/a" style="color:#fff">About</a> <a href="/b" style="color:#fff">Careers</a></div></footer>');
  assert.equal(navigation.find(({ region }) => region === 'footer')?.backgroundColor, 'rgb(10, 37, 64)');
});

test('a header of several bars is read row by row', { timeout: 60_000 }, async () => {
  const bars = '<header style="background:#182c4d;height:176px"><a href="/">Agency</a></header><nav style="background:#0a1629;height:64px;border-bottom:8px solid #f36c52"><a href="/a">Parts</a> <a href="/b">Guides</a></nav>';
  const menu = '<a href="/a">Parts</a> <a href="/b">Guides</a>';
  const header = async (html: string) => (await measured(`<body style="margin:0;background:#fff">${html}<main style="height:900px;background:#eee"><a href="/c">Start</a></main>`)).navigation.find(({ region }) => region === 'header');
  const both = [{ backgroundColor: 'rgb(24, 44, 77)', height: 176 }, { backgroundColor: 'rgb(10, 22, 41)', height: 72 }];
  assert.deepEqual((await header(bars))?.rows, both);
  assert.deepEqual((await header(`<div style="position:fixed;top:0;left:0;width:100%"><div style="height:30px;background:green">We use cookies</div></div>${bars}`))?.rows, both);
  for (const [name, html] of Object.entries({
    'one bar': `<header style="background:#182c4d;height:80px">${menu}</header>`,
    'beside a side menu': `<div style="float:left;width:240px;height:600px;background:#888"><div style="height:40px;background:red">Logo</div></div><header style="margin-left:240px;height:64px;background:#101820">${menu}</header>`,
    'a filled logo at the edge': `<header style="height:64px;background:#101820"><a href="/" style="display:inline-block;height:40px;background:red">Logo</a>${menu}</header>`,
    'space above': `<header style="margin-top:16px;height:64px;background:#101820">${menu}</header>`,
    'breadcrumbs without a fill': `<header style="height:64px;background:#101820">${menu}</header><nav style="height:40px">${menu}</nav>`,
    'a divider': `<header style="height:100px;background:#101820"><div style="height:50px"></div><div style="height:1px;background:#fff"></div>${menu}</header>`,
    'a closed panel': `<header style="height:64px;background:#101820">${menu}<div style="position:absolute;top:64px;width:100%;height:0;overflow:hidden"><div style="height:200px;background:#fff"></div></div></header>`,
    'a folded panel': `<header style="background:#101820"><div style="height:64px">${menu}</div><div style="max-height:0;overflow:hidden"><div style="height:200px;background:#fff"></div></div></header>`,
    'a slide that waits at the side': `<header style="background:#101820;overflow:hidden"><div style="height:40px">${menu}</div><div style="height:40px;background:green;transform:translateX(100%)">Next</div></header>`,
    'a page title': `<nav style="height:56px;background:#101820">${menu}</nav><header style="background:#0d6efd;padding:48px 0"><h1 style="margin:0">Welcome</h1></header>`,
    'a fixed menu over a hero': `<nav style="position:fixed;top:0;width:100%;height:56px;background:#101820">${menu}</nav><header style="height:300px;background:#0d6efd"><a href="/go">Start</a><div style="margin-top:60px;height:60px;background:#ff0"></div></header>`,
    'a sticky menu bar inside': `<header style="background:#fff"><div style="height:40px;background:red"></div><div style="position:sticky;top:0;height:64px;background:#101820">${menu}</div></header>`,
    'a layer over the header': `<header style="position:relative;height:64px;background:#fff"><div style="position:absolute;inset:0;background:#101820"></div><a href="/">Logo</a></header><nav style="height:48px;background:#0a2540">${menu}</nav>`,
    'a layer drawn by the style sheet': `<style>#top::before{content:"";position:absolute;inset:0;background:#101820}</style><header id="top" style="position:relative;height:64px;background:#fff"><a href="/">Logo</a></header><nav style="height:48px;background:#0a2540">${menu}</nav>`,
    'a gradient above': `<header style="height:64px;background:linear-gradient(#000,#333)"><a href="/">Logo</a></header><nav style="height:48px;background:#0a2540">${menu}</nav>`,
  })) assert.equal((await header(html))?.rows, undefined, name);
});

test('a header with one link is the site header, not the header of an article', { timeout: 60_000 }, async () => {
  const { navigation } = await measured('<body style="margin:0"><div role="banner" style="background:#220051;height:78px"><a href="/">Design System</a></div>');
  assert.equal(navigation[0].backgroundColor, 'rgb(34, 0, 81)');
  const article = await measured('<body style="margin:0"><main><article><header style="height:120px;background:#fee"><h1>News</h1><a href="/ann">Ann</a></header></article></main>');
  assert.deepEqual(article.navigation, []);
});

test('a page cannot make the rows of a header something else than rows', { timeout: 60_000 }, async () => {
  const page = await browser.newPage();
  await page.setContent('<body style="margin:0"><header style="height:40px;background:#111"><a href="/">Logo</a></header><nav style="height:40px;background:#222"><a href="/a">One</a> <a href="/b">Two</a></nav><script>const slice = Array.prototype.slice; Array.prototype.slice = function (...args) { return args[1] === 6 ? { map: () => "run this" } : slice.apply(this, args); }</script>');
  const [header] = await extractNavigation(page);
  await page.close();
  assert.equal(header?.rows, undefined);
});

test('a menu link looks like the words in it, not like the link around them', { timeout: 60_000 }, async () => {
  const { navigation } = await measured(`<style>a{color:#222;font:400 16px Arial} a span{color:#3c3c43;font:500 13px Arial} a:hover span{color:#42b883} a[aria-current] span{color:#0a7}</style><body style="margin:0"><header style="height:60px;background:#fff"><a href="/a"><span>Docs</span></a> <a href="/b"><span>Team</span></a> <a href="/c" aria-current="page"><span>Blog</span></a>${'<a href="/x" ><svg width="20" height="20"></svg><i style="position:absolute;width:1px;height:1px;overflow:hidden">Code</i></a> '.repeat(4)}</header>`);
  const { states, current } = navigation[0];
  assert.deepEqual([states.default?.fontSize, states.default?.fontWeight, states.default?.color], ['13px', '500', 'rgb(60, 60, 67)']);
  assert.equal(states.hover?.color, 'rgb(66, 184, 131)');
  assert.deepEqual([current?.fontSize, current?.color], ['13px', 'rgb(0, 170, 119)']);
});

test('links to parts of the home page are menu links, not the logo', { timeout: 60_000 }, async () => {
  for (const mark of ['#', '?page=']) {
    const page = await browser.newPage();
    await page.route('https://one.test/', (route) => route.fulfill({ contentType: 'text/html', body: `<body style="margin:0"><header style="height:60px;font:14px Arial"><a href="/" style="font-size:20px">One</a> <a href="${mark}a" style="color:#666">Features</a> <a href="${mark}b" style="color:#666">Pricing</a> <a href="/login" style="font:700 18px Arial;color:#000">Log in</a></header>` }));
    await page.goto('https://one.test/');
    const [header] = await extractNavigation(page);
    await page.close();
    assert.equal(header.states.default?.fontSize, '14px');
  }
});

test('a card that is a link keeps the hover of its title, whatever its text does', { timeout: 60_000 }, async () => {
  const box = '<a class="c" href="/x"><h3>One title</h3><p>A long paragraph with nearly all the words of the card in it, and then some more of them.</p></a>';
  const { cards } = await measured(`<style>.c{display:block;width:300px;padding:20px;margin:20px;border:1px solid #ccc;color:#111} .c p{color:#666} .c:hover{color:#00f}</style><main>${box.repeat(3)}</main>`);
  assert.equal(cards[0].states.hover?.color, 'rgb(0, 0, 255)');
});

test('icon names and words for screen readers are not the look of a menu link', { timeout: 60_000 }, async () => {
  for (const extra of ['<i style="font:24px Material Icons;color:#0a0">keyboard_arrow_down</i>', '<span style="position:absolute;width:1px;overflow:hidden;font-size:10px;color:#f0f">(opens in a new window)</span>']) {
    const { navigation } = await measured(`<body style="margin:0"><header style="height:60px;font:16px Arial">${['Docs', 'Blog', 'Team'].map((name) => `<a href="/${name}" style="color:#222">${name}${extra}</a> `).join('')}</header>`);
    assert.deepEqual([navigation[0].states.default?.fontSize, navigation[0].states.default?.color], ['16px', 'rgb(34, 34, 34)'], extra);
  }
});

const BARS = '<style>body{margin:0;font:16px Arial}header{background:#101820;padding:20px}a{color:#abc}main{height:1500px}.end{background:#59316b;padding:40px}</style>';
const TOP = '<header><a href="/docs">Docs</a> <a href="/blog">Blog</a></header>';
const regions = async (html: string) => (await measured(BARS + html)).navigation.map((n) => `${n.region} ${n.backgroundColor}`);

test('a header under a tall cookie notice is still the header', { timeout: 60_000 }, async () => {
  assert.deepEqual(await regions(`<div style="height:260px">We use cookies</div>${TOP}<main></main>`), ['header rgb(16, 24, 32)']);
  assert.deepEqual(await regions(`<div style="height:260px">Hero</div><main>${TOP}</main>`), []);
  assert.deepEqual(await regions('<div style="height:260px">Bar</div><header><h1>Release notes</h1><a href="/e">Edit</a> <a href="/f">Share</a></header><main></main>'), []);
});

test('a footer is found by its name and place, and also when it only holds icons', { timeout: 60_000 }, async () => {
  const links = '<a href="/a">About</a> <a href="/b">Press</a>';
  assert.deepEqual(await regions(`${TOP}<main></main><div class="site-footer end">${links}</div>`), ['header rgb(16, 24, 32)', 'footer rgb(89, 49, 107)']);
  assert.deepEqual(await regions(`${TOP}<main></main><section id="footer" class="end">${links}</section>`), ['header rgb(16, 24, 32)', 'footer rgb(89, 49, 107)']);
  assert.deepEqual(await regions(`${TOP}<main></main><footer class="end"><a href="/a" aria-label="Chat"><svg width="20" height="20"></svg></a></footer>`), ['header rgb(16, 24, 32)', 'footer rgb(89, 49, 107)']);
  assert.deepEqual(await regions(`${TOP}<main></main><div class="card-footer end">${links}</div><div style="height:400px"></div>`), ['header rgb(16, 24, 32)']);
  for (const other of [
    `<main></main><blockquote>Said<footer class="end">Jane Doe, 2024</footer></blockquote>`,
    `<main></main><div class="card-footer end">${links}</div>`,
    `<main></main><div style="position:fixed;bottom:0;width:100%"><div class="banner-footer end">${links}</div></div>`,
    `<main></main><div class="cookie-footer end" style="position:fixed;bottom:0;width:100%">${links}</div>`,
  ]) {
    assert.deepEqual(await regions(TOP + other), ['header rgb(16, 24, 32)'], other);
    assert.deepEqual(await regions(`${TOP}${other}<div class="site-footer end">${links}</div>`), ['header rgb(16, 24, 32)', 'footer rgb(89, 49, 107)'], other);
  }
});

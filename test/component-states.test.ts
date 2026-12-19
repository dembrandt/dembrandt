import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { extractBadgeStyles, extractButtonStyles, extractInputStyles, extractLinkStyles } from '../lib/extractors/components.js';
import { measureComponentStates } from '../lib/extractors/component-states.js';

let browser: Browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); });

const BTN = 'display:inline-block;padding:10px 20px;border:0;border-radius:4px;font-size:16px;color:#fff;background:#0000ff';
async function measured(css: string, body: string, act: (page: Page) => Promise<void> = async () => {}) {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><style>body{margin:40px}.b{${BTN}}${css}</style><body>${body}</body>`);
  await act(page);
  const before = await page.content();
  const buttons = await extractButtonStyles(page);
  const inputs = await extractInputStyles(page);
  const links = await extractLinkStyles(page);
  const badges = await extractBadgeStyles(page);
  await measureComponentStates(page, { buttons, inputs, links, badges });
  const changed = (await page.content()) !== before;
  const left = await page.evaluate(() => ({ url: location.href, focus: document.activeElement?.tagName, y: scrollY, globals: Object.getOwnPropertySymbols(window).filter((s) => /dembrandt/.test(String(s))).length }));
  await page.close();
  return { buttons, inputs, links, badges, changed, left };
}

test('a button carries what changes on hover, focus and press, and only that', async () => {
  const { buttons: [b] } = await measured(
    '.b:hover{background:#000099}.b:focus-visible{outline:3px solid #ff9900}.b:active{transform:translateY(1px)}', '<button class="b">Buy</button>');
  assert.deepEqual(b.states.hover, { backgroundColor: 'rgb(0, 0, 153)' });
  assert.deepEqual(b.states.focus, { outline: 'rgb(255, 153, 0) solid 3px' });
  assert.equal(b.states.active.transform, 'matrix(1, 0, 0, 1, 0, 1)');
  assert.equal(b.states.default.backgroundColor, 'rgb(0, 0, 255)');
});

test('a press that looks like the hover is not repeated', async () => {
  const { buttons: [same, more] } = await measured('.b:hover{background:#000099}.p:active{opacity:.5}', '<button class="b">Buy</button> <button class="b p" style="border-radius:9px">Sell</button>');
  assert.equal(same.states.active, null);
  assert.deepEqual(more.states.active, { backgroundColor: 'rgb(0, 0, 153)', opacity: '0.5' });
});

test('two buttons keep their own hover', async () => {
  const { buttons } = await measured('.b:hover{background:#000099}.r{background:#cc0000}.r:hover{background:#660000}',
    '<button class="b">Buy</button> <button class="b r">Delete</button>');
  const hover = Object.fromEntries(buttons.map((b) => [b.text, b.states.hover.backgroundColor]));
  assert.deepEqual(hover, { Buy: 'rgb(0, 0, 153)', Delete: 'rgb(102, 0, 0)' });
});

test('the colour is read when the transition has ended', async () => {
  const { buttons: [b] } = await measured('.b{transition:background 400ms}.b:hover{background:#000099}', '<button class="b">Buy</button>');
  assert.deepEqual(b.states.hover, { backgroundColor: 'rgb(0, 0, 153)' });
});

test('a hover made by script is found', async () => {
  const { buttons: [b] } = await measured('', `<button class="b" onmouseenter="this.style.background='#111111'" onmouseleave="this.style.background=''">Buy</button>`);
  assert.deepEqual(b.states.hover, { backgroundColor: 'rgb(17, 17, 17)' });
});

test('a button that changes by itself is left out, not called unchanged', async () => {
  const { buttons: [b] } = await measured('@keyframes k{from{background:#0000ff}to{background:#ff0000}}.b{animation:k 700ms linear infinite alternate}', '<button class="b">Buy</button>');
  assert.deepEqual(Object.keys(b.states), ['default']);
});

const FADE = 'let o=1;const f=()=>{o=Math.max(.5,o-.05);this.style.opacity=o;if(o>.5)requestAnimationFrame(f)};f()';
const ANIMATED: Record<string, { css?: string; attrs?: string; hover: object }> = {
  'keyframes': { css: '@keyframes k{to{background:#ff0000}}.b:hover{animation:k 5s forwards}', hover: { backgroundColor: 'rgb(255, 0, 0)' } },
  'the Web Animations API': { attrs: `onmouseenter="this.animate({backgroundColor:'#ff0000'},{duration:5000,fill:'forwards'})" onmouseleave="this.animate({backgroundColor:'#0000ff'},{duration:5000,fill:'forwards'})"`, hover: { backgroundColor: 'rgb(255, 0, 0)' } },
  'a script, frame by frame': { attrs: `onmouseenter="${FADE}" onmouseleave="this.style.opacity=1"`, hover: { opacity: '0.5' } },
};
for (const [name, { css = '', attrs = '', hover }] of Object.entries(ANIMATED)) {
  test(`a hover animated by ${name} is read at its end`, async () => {
    const { buttons: [b] } = await measured(css, `<button class="b" ${attrs}>Buy</button>`);
    assert.deepEqual(b.states.hover, hover);
    assert.equal(b.states.active, null);
  });
}

const SWAP = (color: string) => `setTimeout(()=>{this.style.background='${color}'},100)`;
const EASE = 'const t=performance.now();const f=()=>{const p=Math.min(1,(performance.now()-t)/300);this.style.opacity=1-p*p*.5;if(p<1)requestAnimationFrame(f)};f()';
const LATE: Record<string, { attrs: string; hover: object }> = {
  'starts late': { attrs: `onmouseenter="${SWAP('#ff0000')}" onmouseleave="this.style.background=''"`, hover: { backgroundColor: 'rgb(255, 0, 0)' } },
  'ends late': { attrs: `onmouseenter="this.style.background='#ff0000'" onmouseleave="${SWAP('')}"`, hover: { backgroundColor: 'rgb(255, 0, 0)' } },
  'starts slowly': { attrs: `onmouseenter="${EASE}" onmouseleave="this.style.opacity=1"`, hover: { opacity: '0.5' } },
};
for (const [name, { attrs, hover }] of Object.entries(LATE)) {
  test(`a hover that ${name} is found, and does not leak into the focus`, async () => {
    const { buttons: [b] } = await measured('.b{outline:0}', `<button class="b" ${attrs}>Buy</button>`);
    assert.deepEqual(b.states.hover, hover);
    assert.equal(b.states.focus, null);
  });
}

test('a hover that never goes away is left out, not called unchanged', async () => {
  const { buttons: [b] } = await measured('', `<button class="b" onmouseenter="this.style.background='#ff0000'">Buy</button>`);
  assert.equal('hover' in b.states, false);
});

test('a press found on one button is kept when an equal one has none', async () => {
  const { buttons: [b] } = await measured('.p:active{opacity:.5}', '<button class="b p">A</button><button class="b">B</button>');
  assert.deepEqual(b.states.active, { opacity: '0.5' });
});

test("the page's own animations keep their place", async () => {
  const page = await browser.newPage();
  await page.setContent(`<style>.b{${BTN}}@keyframes v{to{background:#c2185b}}@keyframes f{to{opacity:0}}
    #s{animation:v linear both;animation-timeline:scroll()}#p{border-radius:9px;animation:f 1s both paused}</style>
    <button class="b" id="s">A</button><button class="b" id="p">B</button><div style="height:3000px"></div>`);
  const buttons = await extractButtonStyles(page);
  await measureComponentStates(page, { buttons, inputs: [], links: [], badges: [] });
  assert.deepEqual(await page.evaluate(() => ['s', 'p'].map((id) => { const c = getComputedStyle(document.getElementById(id)!); return [c.backgroundColor, c.opacity]; })),
    [['rgb(0, 0, 255)', '1'], ['rgb(0, 0, 255)', '1']]);
  await page.close();
});

test('a logo that looks like the nav links does not hide their hover', async () => {
  const { links } = await measured('a{color:#222222;text-decoration:none}.nav a:hover{color:#ff0000}', '<a href="#x">Acme</a><div class="nav"><a href="#a">One</a> <a href="#b">Two</a></div>');
  assert.deepEqual(links.map((l) => l.states.hover), [{ color: 'rgb(255, 0, 0)' }]);
});

test('a hover that comes from the card around the button is not a press', async () => {
  const { buttons: [b] } = await measured('.card{padding:30px}.card:hover .b{color:#ffff00}.b:hover{background:#000099}', '<div class="card"><button class="b">Buy</button></div>');
  assert.equal(b.states.hover.color, 'rgb(255, 255, 0)');
  assert.equal(b.states.active, null);
});

test('an image shown on hover is not stored', async () => {
  const { buttons: [b] } = await measured(`.b:hover{background-image:url(data:image/png;base64,${'A'.repeat(50_000)})}`, '<button class="b">Buy</button>');
  assert.equal(b.states.hover, null);
});

test('a button that has the focus already still shows its focus state', async () => {
  const { buttons: [b] } = await measured('.b{outline:0}.b:focus{background:#000099}', '<button class="b">Buy</button>', (page) => page.focus('.b'));
  assert.deepEqual(b.states.focus, { backgroundColor: 'rgb(0, 0, 153)' });
});

test('a fixed layer is lifted for the measurement and put back', async () => {
  const page = await browser.newPage();
  await page.setContent(`<style>.b{${BTN}}.b:hover{opacity:.5}</style><button class="b">Buy</button><div id="layer" style="position:fixed;inset:0;display:grid"></div>`);
  const buttons = await extractButtonStyles(page);
  await measureComponentStates(page, { buttons, inputs: [], links: [], badges: [] });
  assert.deepEqual(buttons[0].states.hover, { opacity: '0.5' });
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('layer')!).display), 'grid');
  await page.close();
});

test('null means measured and unchanged', async () => {
  const { buttons: [b], links: [l] } = await measured('a{color:#0000ee;outline:0}.b{outline:0}', '<button class="b">Buy</button><p><a href="#x">Read</a></p>');
  assert.deepEqual([b.states.hover, b.states.focus, b.states.active], [null, null, null]);
  assert.equal(b.states.default.color, 'rgb(255, 255, 255)');
  assert.ok(l);
});

test('a control out of reach has no state at all, instead of a claim that nothing changes', async () => {
  const { buttons: [b] } = await measured('.b:hover{background:#000099}', '<div style="position:relative"><button class="b">Buy</button><div style="position:absolute;inset:0;z-index:2"></div></div>');
  assert.ok(b);
  assert.equal('hover' in b.states, false);
});

test('when the first of two equal buttons is covered, the other one answers', async () => {
  const { buttons: [b] } = await measured('.b:hover{background:#000099}', '<div style="position:relative;display:inline-block"><button class="b">A</button><div style="position:absolute;inset:0"></div></div><button class="b">B</button>');
  assert.deepEqual(b.states.hover, { backgroundColor: 'rgb(0, 0, 153)' });
});

test('a link reports its own hover, not any rule that names a:hover', async () => {
  const { links } = await measured('a{color:#0000ee;text-decoration:none}.menu a:hover{color:#ff0000}.copy a:hover{text-decoration:underline}', '<p class="copy"><a href="#x">Read</a></p>');
  assert.deepEqual(links.map((l) => l.states.hover), [{ textDecoration: 'underline' }]);
});

test('a border or outline that is not drawn is no change when only its colour follows the text', async () => {
  const { links: [l] } = await measured('a{color:#0000ee}a:hover{color:#ff0000}', '<a href="#x">Read</a>');
  assert.deepEqual(l.states.hover, { color: 'rgb(255, 0, 0)' });
});

test('an input carries its hover and keeps its measured focus', async () => {
  const { inputs } = await measured('input{border:1px solid #999999;outline:0}input:hover{border-color:#333333}input:focus{border-color:#0000ff}', '<input type="text">');
  assert.deepEqual(inputs.text[0].states.hover, { border: '1px solid rgb(51, 51, 51)' });
  assert.match(inputs.text[0].states.focus.border, /rgb\(0, 0, 255\)/);
});

test('a badge carries its hover in both lists', async () => {
  const { badges } = await measured('.tag{display:inline-block;padding:2px 8px;font-size:12px;background:#eeeeee;color:#222222}.tag:hover{background:#dddddd}', '<a href="#x" class="tag">New</a>');
  assert.deepEqual(badges.all[0].states.hover, { backgroundColor: 'rgb(221, 221, 221)' });
  assert.deepEqual(badges.byVariant.neutral[0].states, badges.all[0].states);
});

test('a look found only on disabled controls is marked, and gets no states', async () => {
  const { buttons, inputs } = await measured('.b:disabled{background:#cccccc}.b:hover{opacity:.5}', '<button class="b">Buy</button> <button class="b" disabled>Sold out</button><input type="text" disabled>');
  const by = Object.fromEntries(buttons.map((b) => [b.text, b]));
  assert.equal(by['Sold out'].disabled, true);
  assert.deepEqual(Object.keys(by['Sold out'].states), ['default']);
  assert.equal('disabled' in by.Buy, false);
  assert.equal(inputs.text[0].disabled, true);
});

test('measuring clicks nothing and leaves the page as it was', async () => {
  const { changed, left } = await measured('.b:hover{background:#000099}',
    `<div style="height:3000px"></div><button class="b" onclick="document.body.dataset.clicked=1" onmousedown="document.body.dataset.pressed=1">Buy</button><form onsubmit="document.body.dataset.sent=1"><input type="text"></form><a href="https://example.com/" style="color:red">Away</a>`);
  assert.equal(changed, false);
  assert.deepEqual(left, { url: 'about:blank', focus: 'BODY', y: 0, globals: 0 });
});

test('the focus ring shows although the last input was a click', async () => {
  const { buttons: [b] } = await measured('.b{outline:0}.b:focus-visible{outline:3px solid #ff9900}', '<button class="b">Buy</button><input id="i" type="checkbox">', async (page) => { await page.click('#i'); await page.click('#i'); });
  assert.deepEqual(b.states.focus, { outline: 'rgb(255, 153, 0) solid 3px' });
});

test('the pass stops at its deadline and keeps what it has', async () => {
  const page = await browser.newPage();
  await page.setContent(`<style>.b{${BTN}}.b:hover{opacity:.5}</style>` + [1, 2, 3].map((r) => `<button class="b" style="border-radius:${r}px">${r}</button>`).join(' '));
  const buttons = await extractButtonStyles(page);
  await measureComponentStates(page, { buttons, inputs: [], links: [], badges: [] }, { budgetMs: 0 });
  assert.ok(buttons.length === 3 && buttons.every((b) => !('hover' in b.states)));
  await page.close();
});

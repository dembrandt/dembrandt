import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { extractSections } from '../lib/extractors/sections.js';
import { extractControls } from '../lib/extractors/controls.js';
import { measureComponentStates } from '../lib/extractors/component-states.js';
import { generateDesignMd } from '../lib/formatters/markdown.js';

let browser: Browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

const icon = '<svg width="20" height="20"><rect width="20" height="20"/></svg>';
const band = (color: string, inner: string) => `<div style="background:${color};padding:96px 0"><div style="width:1000px;margin:auto">${inner}</div></div>`;
const grid = ['One', 'Two'].map((t) => `<div style="height:150px"><h3>${t}</h3><p>Some words</p></div>`).join('');
const PAGE = `<!doctype html><style>
  body{margin:0;font:16px Arial;color:#222} h1,h2,h3,p{margin:0} h1{font-size:48px} h2{font-size:32px}
  [role=tab]{all:unset;display:inline-block;padding:8px 16px;color:#666;margin-right:8px} [role=tab][aria-selected=true]{color:#000;border-bottom:2px solid #0055ff} [role=tab]:hover{color:#0055ff}
  .round{width:40px;height:40px;border:0;border-radius:20px;background:#eee;padding:10px} .round:hover{background:#ccc}
  details{border-bottom:1px solid #dddddd} summary{padding:16px 0;font-weight:600}
</style><header style="height:64px"><a href="/">Home</a><button class="round" aria-label="Search">${icon}</button></header><main><div>
${band('#ffffff', '<h1>Main thing</h1><p>Intro</p>')}
${band('#f4f4f4', `<h2>Features</h2><div>${grid}</div>`)}
${band('#101820', `<div role="tablist"><button role="tab" aria-selected="true">First</button><button role="tab" aria-selected="false">Second</button><button role="tab" aria-selected="false">Third</button></div><h2>Tabs</h2>`)}
${band('#f4f4f4', `<h2>Questions</h2><details><summary>How long?</summary>A</details><details><summary>How much?</summary>B</details>`)}
</div></main><button class="round" aria-label="Chat">${icon}</button><button class="round">${icon} Words</button><button class="dot" style="width:16px;height:16px" aria-label="Slide 1"></button><footer><p>End</p></footer>`;

async function measured(html: string) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.setContent(html);
  const sections = await extractSections(page), controls = await extractControls(page);
  await measureComponentStates(page, { buttons: [], inputs: {}, links: [], badges: {}, ...controls });
  await page.close();
  return { sections, ...controls };
}

test('the page is read as its bands, and a heading keeps the grid below it', { timeout: 60_000 }, async () => {
  const { sections } = await measured(PAGE);
  assert.deepEqual(sections.map((s) => [s.text, s.hero, s.backgroundColor]), [
    ['Main thing', true, 'rgb(255, 255, 255)'], ['Features', false, 'rgb(244, 244, 244)'], ['Tabs', false, 'rgb(16, 24, 32)'], ['Questions', false, 'rgb(244, 244, 244)'],
  ]);
  assert.deepEqual([sections[1].space?.top, sections[1].box.width, sections[1].heading?.fontSize], [96, 1280, '32px']);
  assert.ok(sections[1].space!.bottom >= 96 && sections[1].content!.width <= 1000);
});

test('content that has not faded in yet and words in a positioned box still have their place', { timeout: 60_000 }, async () => {
  const { sections } = await measured(`<style>h2,p{margin:0}</style><main>${band('#fff', '<h2 style="opacity:0">Late</h2>')}<div style="position:relative;height:500px"><h2>Two</h2><p style="position:absolute;bottom:50px;height:20px">Low words</p></div>${band('#eee', '')}</main>`);
  assert.deepEqual(sections.map((s) => [s.text, s.space?.bottom, s.content === null]), [['Late', 96, false], ['Two', 50, false], ['', undefined, true]]);
});

test('carousel dots are not tabs', { timeout: 60_000 }, async () => {
  const dot = '<button role="tab" style="width:16px;height:16px"><span style="position:absolute;width:1px;height:1px;overflow:hidden">Go to slide</span></button>';
  assert.deepEqual((await measured(`<div role="tablist">${dot}${dot}${dot}</div>`)).tabs, []);
});

test('a page of one part has no sections', { timeout: 60_000 }, async () => {
  const { sections } = await measured('<main style="height:900px"><h1>Only this</h1><p>Text</p></main>');
  assert.deepEqual(sections, []);
});

test('tabs are read with the selected one apart and the hover of the others', { timeout: 60_000 }, async () => {
  const { tabs: [tabs] } = await measured(PAGE);
  assert.deepEqual([tabs.tabs, tabs.text, tabs.gap, tabs.states.default.color, tabs.states.hover?.color], [3, 'Second', '8px', 'rgb(102, 102, 102)', 'rgb(0, 85, 255)']);
  assert.deepEqual([tabs.selected?.color, tabs.selected?.border], ['rgb(0, 0, 0)', '2px solid rgb(0, 85, 255)']);
});

test('accordion rows and icon buttons are read, and a button with words or no icon is not one', { timeout: 60_000 }, async () => {
  const { accordions, iconButtons } = await measured(PAGE);
  assert.deepEqual(accordions.map((a) => [a.count, a.text, a.border, a.states.default.fontWeight]), [[2, 'How long?', '1px solid rgb(221, 221, 221)', '600']]);
  assert.deepEqual(iconButtons.map((b) => [b.count, b.text, b.box.width, b.icon.width, b.states.hover?.backgroundColor]), [[2, 'Search', 40, 20, 'rgb(204, 204, 204)']]);
});

test('DESIGN.md names the sections and controls', { timeout: 60_000 }, async () => {
  const components = { buttons: [], inputs: [], links: [], badges: [], ...await measured(PAGE) };
  const md = generateDesignMd({ url: 'https://example.com', colors: { palette: [], semantic: {}, cssVariables: {} }, typography: { styles: [], sources: {} }, spacing: { commonValues: [] }, borderRadius: { values: [] }, components } as never);
  for (const line of [/\*\*Hero section\*\*: height \d+px/, /\*\*Page sections\*\*: 3 after the hero.*usual space above the content 96px/, /\*\*Tabs\*\*:.*selected.*line 2px/, /\*\*Accordion row\*\*:/, /\*\*Icon button\*\*: size 40x40px/]) assert.match(md, line);
});

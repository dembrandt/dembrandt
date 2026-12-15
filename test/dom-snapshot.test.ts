import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupRepeats, joinGlyphs, stackLayers, toDomYaml, unwrap } from '../lib/dom/snapshot.js';
import type { DomNode } from '../lib/dom/read.js';

const node = (t: string, over: Partial<DomNode> = {}): DomNode => ({ t, b: [0, 0, 10, 10], a: {}, k: [], ...over });
const link = (text: string, y: number) => node('a', { b: [0, y, 80, 20], a: { href: `/${text}` }, k: [text] });

test('alike siblings are written once with their count and the other labels', () => {
  const nav = groupRepeats(node('nav', { k: [link('Docs', 0), link('Blog', 20), link('Pricing', 40)] }));
  assert.equal(nav.k.length, 1);
  assert.deepEqual((nav.k[0] as DomNode).a, { href: '/Docs', repeat: '3', others: 'Blog (/Blog) | Pricing (/Pricing)' });
});

test('a menu keeps every address, and a card with several links claims none', () => {
  const names = ['Home', 'Docs', 'Blog', 'Pricing', 'Jobs', 'Press', 'Help'];
  const menu = groupRepeats(node('ul', { k: names.map((t, i) => node('li', { k: [link(t, i * 20)] })) }));
  assert.equal((menu.k[0] as DomNode).a.others, names.slice(1).map((t) => `${t} (/${t})`).join(' | '));
  const cards = groupRepeats(node('div', { k: ['One', 'Two', 'Three'].map((t) => node('div', { k: [link(t, 0), link(`${t}-more`, 20)] })) }));
  assert.equal((cards.k[0] as DomNode).a.others, 'Two-more | Three-more');
});

test('a link with no text is listed by its address', () => {
  const icons = groupRepeats(node('div', { k: ['/x', '/y', '/z'].map((href) => node('a', { a: { href }, k: [node('svg')] })) }));
  assert.equal((icons.k[0] as DomNode).a.others, '/y | /z');
});

test('siblings of another shape break the run', () => {
  const ul = groupRepeats(node('ul', { k: [link('A', 0), node('a', { a: { href: '/b', aria: 'b' }, k: ['B'] }), link('C', 40), 'tail', link('D', 60)] }));
  assert.equal(ul.k.length, 5);
});

test('runs are grouped at every depth', () => {
  const footer = groupRepeats(node('footer', { k: [node('ul', { k: [link('x', 0), link('y', 20), link('z', 40)] })] }));
  assert.equal(((footer.k[0] as DomNode).k[0] as DomNode).a.repeat, '3');
});

test('one element per line, children two spaces in, no sizes', () => {
  const yaml = toDomYaml({
    url: 'https://example.test/',
    meta: { pageHeight: 900, title: 'Example: home', lang: 'en', description: null },
    root: node('body', { b: [0, 0, 1440, 900], k: [node('h1', { b: [10, 20, 300, 40], k: ['Hi'] }), node('img', { b: [0, 0, 120, 40], a: { src: '/logo.svg' } }), link('Docs', 80)] }),
  });
  assert.equal(yaml, [
    'format: 1',
    'url: https://example.test/',
    'meta:',
    '  pageHeight: 900',
    '  title: "Example: home"',
    '  lang: en',
    'dom:',
    '  - body:',
    '    - h1: Hi',
    '    - img src=/logo.svg',
    '    - a href=/Docs: Docs',
    '',
  ].join('\n'));
});

test('a repeated divider between alike siblings does not break the run', () => {
  const q = (t: string) => node('button', { k: [node('p', { k: [t] })] });
  const faq = groupRepeats(node('div', { k: [q('One?'), node('hr'), q('Two?'), node('hr'), q('Three?'), node('hr')] }));
  assert.deepEqual(faq.k.map((c) => (c as DomNode).t), ['button', 'hr']);
  assert.deepEqual((faq.k[0] as DomNode).a, { between: 'hr', repeat: '3', others: 'Two? | Three?' });
});

test('the label of a repeat is its longest text with a letter or digit in it', () => {
  const quote = (t: string) => node('figure', { k: [node('span', { k: ['“ ” “'] }), node('p', { k: [t] })] });
  const wall = groupRepeats(node('div', { k: [quote('Hi'), quote('Yo'), quote('Ok')] }));
  assert.equal((wall.k[0] as DomNode).a.others, 'Yo | Ok');
});

test('the snapshot names the run and version that wrote it, as the JSON does', () => {
  const yaml = toDomYaml({ url: 'https://example.test/', meta: { pageHeight: 900, title: '', lang: null, description: null }, root: null },
    { snapshotId: 'abc', dembrandtVersion: '0.43.0', viewport: { width: 1920, height: 1080 } });
  assert.match(yaml, /^format: 1\nurl: https:\/\/example.test\/\nmeta:\n {2}snapshotId: abc\n {2}dembrandtVersion: "0.43.0"\n {2}viewport: \{ width: 1920, height: 1080 \}\n/);
});

test('two alike siblings are both listed, in order', () => {
  const code = groupRepeats(node('code', { k: [node('span', { k: ['$'] }), node('span', { k: ['npm'] }), 'i -g'] }));
  assert.deepEqual(code.k.map((c) => (typeof c === 'string' ? c : c.k[0])), ['$', 'npm', 'i -g']);
});

test('a bare div or span around one element gives way to it', () => {
  const tree = unwrap(node('nav', { k: [node('div', { k: [node('span', { k: [link('Docs', 0)] })] })] }));
  assert.deepEqual(tree.k.map((c) => [(c as DomNode).t, (c as DomNode).w]), [['a', ['div', 'span']]]);
});

test('a bare wrapper around text, or with a label, stays', () => {
  const tree = unwrap(node('nav', { k: [node('span', { k: ['$'] }), node('div', { a: { role: 'tab' }, k: [link('x', 0)] })] }));
  assert.deepEqual(tree.k.map((c) => (c as DomNode).t), ['span', 'div']);
});

test('a value is quoted only where YAML would read it as something else', () => {
  const yaml = toDomYaml({ url: 'https://example.test/', meta: { pageHeight: 1, title: '', lang: null, description: null },
    root: node('p', { k: ['Note: read this', '42', 'yes', '- item', 'plain words', 'ends with:'] }) });
  assert.match(yaml, /- "Note: read this"\n {4}- "42"\n {4}- "yes"\n {4}- "- item"\n {4}- plain words\n {4}- "ends with:"\n/);
});

test('a long run names four others and marks the rest', () => {
  const logos = groupRepeats(node('ul', { k: Array.from({ length: 6 }, (_, i) => node('li', { k: [node('img', { a: { src: `/${i}.png`, alt: `Company number ${i} makes industrial equipment` } })] })) }));
  const yaml = toDomYaml({ url: 'https://example.test/', meta: { pageHeight: 1, title: '', lang: null, description: null }, root: logos });
  assert.match(yaml, /others=Company number 1 makes industrial equipment \| .* \| Company number 4 makes industrial equipment \| …:\n/);
  assert.match(yaml, /- li\*6 others=/);
});

test('an empty bare div or span is left out', () => {
  const tree = unwrap(node('section', { k: [node('div'), node('h2', { k: ['Title'] }), node('span'), node('div', { a: { bg: '/hero.jpg' } })] }));
  assert.deepEqual(tree.k.map((c) => (c as DomNode).t), ['h2', 'div']);
});

test('an element that lost wrappers says how many', () => {
  const yaml = toDomYaml({ url: 'https://example.test/', meta: { pageHeight: 1, title: '', lang: null, description: null },
    root: node('nav', { k: [node('div', { k: [link('Home', 0)] }), node('div', { k: [node('div', { w: ['section'], k: [node('div', { k: [link('App', 20)] })] })] }), node('button', { k: ['Menu'] })] }) });
  assert.match(yaml, /\n {2}- nav:\n {4}- …>a href=\/Home: Home\n {4}- …4>a href=\/App: App\n {4}- button: Menu\n/);
});

test('YAML infinity and not-a-number spellings and cut emoji stay text', () => {
  const yaml = toDomYaml({ url: 'https://example.test/', meta: { pageHeight: 1, title: '.inf', lang: null, description: null },
    root: node('p', { a: { aria: '😀'.repeat(130) }, k: ['.NaN', '-.Inf'] }) });
  assert.match(yaml, /title: ".inf"\n/);
  assert.match(yaml, /- ".NaN"\n.*- "-.Inf"\n/s);
  assert.doesNotMatch(yaml, /\uFFFD/);
  assert.ok(yaml.includes(`aria=${'😀'.repeat(120)}:`));
});

test('text cut into one span per character reads as the text', () => {
  const glyph = (c: string) => node('span', { k: [c] });
  const value = joinGlyphs(node('span', { k: [...'1.76%'].map(glyph) }));
  assert.deepEqual(value.k, ['1.76%']);
});

test('spans holding words are not joined', () => {
  const words = joinGlyphs(node('p', { k: ['Get', 'paid', 'now'].map((w) => node('span', { k: [w] })) }));
  assert.equal(words.k.length, 3);
});

test('a copy drawn over the same box with the same text is one element in two layers', () => {
  const h1 = (aria?: string) => node('h1', { b: [448, 319, 959, 221], a: aria ? { aria } : {}, k: ['Grow your revenue.'] });
  const hero = stackLayers(node('section', { k: [h1(), h1()] }));
  assert.equal(hero.k.length, 1);
  assert.equal((hero.k[0] as DomNode).a.layers, '2');
});

test('alike elements in different boxes stay apart', () => {
  const two = stackLayers(node('ul', { k: [link('A', 0), link('A', 20)] }));
  assert.equal(two.k.length, 2);
});

test('the snapshot writes layers once and per-character text whole', () => {
  const h1 = () => node('h1', { b: [0, 0, 900, 200], k: ['Grow.'] });
  const yaml = toDomYaml({ url: 'https://example.test/', meta: { pageHeight: 900, title: 't', lang: null, description: null },
    root: node('main', { b: [0, 0, 1440, 900], k: [h1(), h1(), node('span', { k: [...'42%'].map((c) => node('span', { k: [c] })) })] }) });
  assert.match(yaml, /\n {4}- h1 layers=2: Grow\.\n {4}- span: 42%\n$/);
});

test('glyph spans keep the spaces between words', () => {
  const glyph = (c: string) => node('span', { k: [c] });
  assert.deepEqual(joinGlyphs(node('span', { k: [...'Hi you'].map(glyph) })).k, ['Hi you']);
});

test('copies in one box with different attributes are kept apart', () => {
  const img = (src: string) => node('img', { b: [0, 0, 200, 100], a: { src } });
  assert.equal(stackLayers(node('div', { k: [img('a.png'), img('b.png')] })).k.length, 2);
});

test('times, dates and merge keys are quoted for every YAML reader', () => {
  const yaml = toDomYaml({ url: 'https://example.test/', meta: { pageHeight: 1, title: '12:30', lang: null, description: '2024-01-01T10:00:00Z' },
    root: node('p', { k: ['<<', node('span', { k: ['='] })] }) });
  assert.match(yaml, /title: "12:30"/);
  assert.match(yaml, /- span: "="/);
  assert.match(yaml, /description: "2024-01-01T10:00:00Z"/);
  assert.match(yaml, /- "<<"/);
});

test('a cut snapshot says so, and the page viewport tag does not clash with the run viewport', () => {
  const yaml = toDomYaml({ url: 'https://example.test/', meta: { pageHeight: 1, title: '', lang: null, description: null, metaViewport: 'width=device-width', truncated: true }, root: null },
    { viewport: { width: 1920, height: 1080 } });
  assert.equal(yaml.match(/^ {2}viewport:/gm)?.length, 1);
  assert.match(yaml, /metaViewport: width=device-width\n {2}truncated: true\n/);
});

test('a bare wrapper of images or controls is kept, only a whitespace-only one goes', () => {
  const row = node('div', { k: [node('img', { a: { src: 'a.png' } }), node('img', { b: [20, 0, 10, 10], a: { src: 'b.png' } })] });
  const out = joinGlyphs(node('section', { k: [node('h2', { k: ['Trusted by'] }), row, node('span', { k: [' '] })] }));
  assert.equal(out.k.length, 2);
  assert.equal((out.k[1] as DomNode).k.length, 2);
});

test('glyph spans of only spaces leave nothing behind', () => {
  assert.deepEqual(joinGlyphs(node('p', { k: [' ', ' ', ' '].map((c) => node('span', { k: [c] })) })).k, []);
});

test('unprintable characters are escaped, and a lone surrogate becomes a replacement character', () => {
  const yaml = toDomYaml({ url: 'https://example.test/', meta: { pageHeight: 1, title: '', lang: null, description: null },
    root: node('p', { k: ['a\u007fb', 'line sep', 'half \ud800 pair', 'emoji 😀 stays'] }) });
  assert.match(yaml, /- "a\\u007fb"/);
  assert.match(yaml, /- "line\\u2028sep"/);
  assert.match(yaml, /- half � pair/);
  assert.match(yaml, /- emoji 😀 stays/);
});

test('a column of links claims no address, and a key stays short enough for YAML', () => {
  const column = (t: string) => node('div', { k: [node('h3', { k: [t] }), node('ul', { k: ['one', 'two', 'three'].map((p, i) => link(`${t}/${p}`, i * 20)) })] });
  const footer = groupRepeats(node('footer', { k: ['Product', 'Company', 'Legal'].map(column) }));
  assert.equal((footer.k[0] as DomNode).a.others?.includes('('), false);
  const far = Array.from({ length: 14 }, (_, i) => node('a', { a: { href: `https://example.test/${'x'.repeat(90)}/${i}` }, k: [`Page ${i}`] }));
  const yaml = toDomYaml({ url: 'https://example.test/', meta: { pageHeight: 900, title: 'x', lang: 'en', description: null }, root: node('body', { k: [node('nav', { k: far })] }) });
  assert.ok(yaml.split('\n').every((line) => line.length < 1024));
  assert.match(yaml, /Page 4 \(https.* \| …/);
});

test('an address is named by its link, and by the card when every link says the same', () => {
  const card = (title: string, text: string) => node('div', { k: [node('a', { a: { href: `/${title}` }, k: [text] }), node('p', { k: [`${title} and a longer line`] })] });
  const others = (cards: DomNode[]) => (groupRepeats(node('div', { k: cards })).k[0] as DomNode).a.others;
  assert.equal(others(['Hat', 'Cap', 'Bag'].map((t) => card(t, t))), 'Cap (/Cap) | Bag (/Bag)');
  const rated = (t: string) => node('div', { k: [link(t, 0), ...Array.from({ length: 5 }, () => node('svg'))] });
  assert.equal(others(['Hat', 'Cap', 'Bag'].map(rated)), 'Cap (/Cap) | Bag (/Bag)');
  assert.equal(others(['Hat', 'Cap', 'Bag'].map((t) => card(t, 'Read more'))), 'Cap and a longer line (/Cap) | Bag and a longer line (/Bag)');
});

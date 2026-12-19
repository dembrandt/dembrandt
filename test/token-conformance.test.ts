import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readTokenDocument, parseTokenFile, checkConformance, commitFromEnv } from '../lib/token-conformance.js';
import { convertColor } from '../lib/colors.js';
import { generateConformanceMd } from '../lib/formatters/conformance-md.js';
import { conformanceAnnotations, detectCiSystem, driftAnnotations, emitDriftAnnotations } from '../lib/ci-annotations.js';

const DOC = {
  color: {
    $type: 'color',
    brand: { primary: { $value: '#0057ff' }, ink: { $value: { colorSpace: 'srgb', components: [0.1, 0.1, 0.1] } } },
    surface: { $value: 'rgb(255, 255, 255)' },
    action: { $value: '{color.brand.primary}' },
    deep: { $value: '{color.action}' },
    broken: { $value: '{color.nowhere}' },
  },
  radius: { $type: 'dimension', sm: { $value: '4px' }, lg: { $value: { value: 1, unit: 'rem' } } },
  type: { body: { $type: 'typography', $value: { fontFamily: 'Inter', fontSize: '1rem' } }, caption: { $type: 'fontSize', $value: '12px' } },
  motion: { fast: { $type: 'duration', $value: '100ms' } },
};

test('readTokenDocument flattens groups, inherits $type, resolves aliases and reads composite font sizes', () => {
  const tokens = readTokenDocument(DOC, 'tokens.json');
  const byName = Object.fromEntries(tokens.map((t) => [t.name, t.value]));
  assert.deepEqual(byName, {
    'color.brand.primary': '#0057ff',
    'color.brand.ink': '#1a1a1a',
    'color.surface': '#ffffff',
    'color.action': '#0057ff',
    'color.deep': '#0057ff',
    'radius.sm': 4,
    'radius.lg': 16,
    'type.body.fontSize': 16,
    'type.caption': 12,
  });
  assert.ok(tokens.every((t) => t.source === 'tokens.json'));
});

test('parseTokenFile rejects bad JSON and a file with nothing to compare against', () => {
  assert.throws(() => parseTokenFile('{', 'a.json'), /a\.json: not valid JSON/);
  assert.throws(() => parseTokenFile('{"motion":{"fast":{"$type":"duration","$value":"1s"}}}', 'b.json'), /no colour or dimension tokens/);
});

function result() {
  return {
    url: 'https://app.example.com/',
    colors: {
      detected: [
        { color: 'rgb(0, 87, 255)', normalized: '#0057ff', count: 40 },
        { color: 'rgb(0, 88, 254)', normalized: '#0058fe', count: 3 },
        { color: 'rgb(214, 51, 108)', normalized: '#d6336c', count: 7 },
        { color: 'rgb(214, 51, 108)', normalized: '#d6336c', count: 1 },
      ],
      palette: [],
    },
    borderRadius: { values: [{ value: '4px', count: 9 }, { value: '6px', count: 2 }, { value: '50%', count: 1 }] },
    typography: { styles: [{ size: '16px (1.00rem)', count: 20 }, { size: '13px (0.81rem)', count: 5 }, { size: '13px', count: 1 }] },
  } as never;
}

test('checkConformance passes near-identical colours and exact dimensions, and lists the rest worst first', () => {
  const report = checkConformance(result(), readTokenDocument(DOC, 'tokens.json'), { checkedAt: 't', commit: 'abc' });
  assert.deepEqual(report.categories, {
    color: { checked: 3, offToken: 1, tokens: 5 },
    radius: { checked: 2, offToken: 1, tokens: 2 },
    fontSize: { checked: 2, offToken: 1, tokens: 2 },
  });
  assert.deepEqual(report.offToken.map((r) => [r.category, r.value, r.count, r.nearest?.name, r.distance]), [
    ['color', '#d6336c', 8, undefined, null],
    ['fontSize', '13px', 6, 'type.caption', 1],
    ['radius', '6px', 2, 'radius.sm', 2],
  ]);
  assert.equal(report.commit, 'abc');
  assert.deepEqual(report.tokens, { color: 5, radius: 2, fontSize: 2, dimension: 0 });
  assert.deepEqual(report.tokenSources, ['tokens.json']);
});

test('checkConformance with no colour tokens reports every colour as off token with no nearest', () => {
  const report = checkConformance(result(), readTokenDocument({ radius: { $type: 'dimension', a: { $value: '4px' } } }, 'r.json'));
  assert.equal(report.categories.color.offToken, 3);
  assert.equal(report.categories.color.tokens, 0);
  assert.equal(report.offToken.find((r) => r.category === 'color')?.nearest, null);
});

test('a font size is never matched against a radius token, and a file without font sizes says so', () => {
  const doc = { radius: { $type: 'dimension', lg: { $value: '16px' } } };
  const tokens = readTokenDocument(doc, 'r.json');
  assert.deepEqual(tokens.map((t) => [t.name, t.kind]), [['radius.lg', 'radius']]);
  const report = checkConformance(result(), tokens);
  assert.equal(report.categories.fontSize.tokens, 0);
  assert.equal(report.categories.fontSize.offToken, 2);
  assert.ok(report.offToken.filter((r) => r.category === 'fontSize').every((r) => r.nearest === null));
  const md = generateConformanceMd(report);
  assert.match(md, /\| Font size \| none of this type \| 2 \| 2 \|/);
});

test('a kind with no named tokens falls back to unnamed dimensions, so shape.* still answers for radii', () => {
  const doc = { shape: { $type: 'dimension', sm: { $value: '4px' }, md: { $value: '6px' } } };
  const report = checkConformance(result(), readTokenDocument(doc, 's.json'));
  assert.equal(report.categories.radius.offToken, 0);
  assert.equal(report.categories.radius.tokens, 2);
  assert.equal(report.tokens.dimension, 2);
  assert.match(generateConformanceMd(report), /2 unnamed dimensions standing in/);
  const named = checkConformance(result(), readTokenDocument({ ...doc, radius: { $type: 'dimension', lg: { $value: '16px' } } }, 's.json'));
  assert.equal(named.categories.radius.offToken, 2);
});

test('generateConformanceMd is plain tables with the verdict against the limit', () => {
  const report = checkConformance(result(), readTokenDocument(DOC, 'tokens.json'), { checkedAt: '2026-10-11T00:00:00.000Z' });
  const md = generateConformanceMd(report, { version: '0.39.0', maxOffToken: 2 });
  assert.match(md, /^# Rendered values against tokens/);
  assert.match(md, /\*\*3 off-token values, above the limit of 2\.\*\*/);
  assert.match(md, /\| Colour \| 5 \| 3 \| 1 \|/);
  assert.match(md, /\| Font size \| `13px` \| 6 \| `type\.caption` \(12px\) \| 1px \|/);
  assert.doesNotMatch(md, /<[a-z]/);
  assert.match(generateConformanceMd(report), /\*\*3 off-token values\.\*\*/);
});

test('conformanceAnnotations speak both runners and only headline when over the limit', () => {
  const report = checkConformance(result(), readTokenDocument(DOC, 'tokens.json'));
  const azure = conformanceAnnotations(report, 'azure', 1);
  assert.equal(azure[0], '##vso[task.logissue type=error]Off-token values: 3 rendered values match no token, limit 1');
  assert.match(azure[1], /^##vso\[task\.logissue type=warning\]color #d6336c seen 8×$/);
  const github = conformanceAnnotations(report, 'github');
  assert.equal(github.length, 3);
  assert.match(github[0], /^::warning::color #d6336c seen 8×/);
});

test('detectCiSystem and commitFromEnv read the runner variables', () => {
  assert.equal(detectCiSystem({ GITHUB_ACTIONS: 'true' }), 'github');
  assert.equal(detectCiSystem({ TF_BUILD: 'True' }), 'azure');
  assert.equal(detectCiSystem({}), null);
  assert.equal(commitFromEnv({ BUILD_SOURCEVERSION: 'deadbeef' }), 'deadbeef');
  assert.equal(commitFromEnv({}), null);
});

test('drift annotations speak Azure Pipelines too, and emit only where a runner or --annotations says', () => {
  const report = {
    status: 'drift', score: 40, threshold: 10,
    summary: { changed: 1, added: 0, removed: 0 }, warnings: ['fonts differ'],
    changes: [{ kind: 'changed', category: 'color', label: 'primary', before: '#000', after: '#111', delta: 3 }],
  } as never;
  const azure = driftAnnotations(report, 'azure');
  assert.equal(azure[0], '##vso[task.logissue type=error]Design drift 40 exceeds threshold 10: 1 changed, 0 added, 0 removed');
  assert.equal(azure[1], '##vso[task.logissue type=warning]Drift comparison caveat: fonts differ');
  assert.match(azure[2], /^##vso\[task\.logissue type=error\]primary #000 -> #111/);
  assert.match(driftAnnotations(report)[0], /^::error title=Design drift 40 exceeds threshold 10::/);
  const seen: string[] = [];
  emitDriftAnnotations(report, (l) => seen.push(l), {});
  assert.equal(seen.length, 0);
  emitDriftAnnotations(report, (l) => seen.push(l), {}, 'azure');
  assert.equal(seen.length, 3);
});

test('a component colour is read in its own colour space', () => {
  const hex = (colorSpace: string, components: Array<number | string>) =>
    readTokenDocument({ c: { $type: 'color', $value: { colorSpace, components } } }, 't')[0]?.value;
  assert.equal(hex('oklch', [0.5231, 0.2716, 277.1]), convertColor('oklch(0.5231 0.2716 277.1)')?.hex);
  assert.notEqual(hex('oklch', [0.5231, 0.2716, 277.1]), '#8545ff');
  assert.equal(hex('hsl', [240, 100, 50]), '#0000ff');
  assert.equal(hex('hwb', [0, 0, 0]), '#ff0000');
  assert.equal(hex('lab', [100, 0, 0]), '#ffffff');
  assert.equal(hex('srgb-linear', [1, 0, 0]), '#ff0000');
  assert.equal(hex('oklab', [0, 'none', 'none']), '#000000');
  assert.equal(hex('display-p3', [1, 1, 1]), '#ffffff');
});

const TYPE_AND_SHAPE = (tokens: object) => readTokenDocument(tokens as never, 't.json');
const px = (value: string) => ({ $type: 'dimension', $value: value });
const rendered = (radii: string[], sizes: string[], colors: string[] = []) => ({
  url: 'https://app.example.com/', colors: { detected: colors.map((c) => ({ color: c, normalized: c, count: 1 })), palette: [] },
  borderRadius: { values: radii.map((value) => ({ value, count: 1 })) }, typography: { styles: sizes.map((size) => ({ size, count: 1 })) },
} as never);
const suggestions = (page: never, tokens: object) =>
  Object.fromEntries(checkConformance(page, TYPE_AND_SHAPE(tokens)).offToken.map((r) => [r.value, r.nearest?.name ?? null]));

test('a value far from every token is off token with no suggestion and no distance', () => {
  const tokens = { color: { brand: { $type: 'color', $value: '#0057ff' } }, font: { h2: px('30px') }, radius: { lg: px('16px') } };
  const { offToken } = checkConformance(rendered(['4px'], ['13px'], ['#d6336c']), TYPE_AND_SHAPE(tokens));
  assert.deepEqual(offToken.map((r) => [r.value, r.nearest, r.distance]), [['#d6336c', null, null], ['13px', null, null], ['4px', null, null]]);
});

test('a suggestion is at most 2px or a fifth of the larger value away', () => {
  const tokens = { font: { sm: px('12px'), xl: px('40px') }, radius: { sm: px('4px'), xl: px('40px') } };
  assert.deepEqual(suggestions(rendered(['6px', '7px', '32px', '31px'], ['15px', '10px', '48px', '50px', '51px']), tokens), {
    '6px': 'radius.sm', '7px': null, '32px': 'radius.xl', '31px': null,
    '15px': 'font.sm', '10px': 'font.sm', '48px': 'font.xl', '50px': 'font.xl', '51px': null,
  });
});

test('a near colour keeps its suggestion', () => {
  assert.deepEqual(suggestions(rendered([], [], ['#0a4fe0']), { color: { brand: { $type: 'color', $value: '#0057ff' } } }), { '#0a4fe0': 'color.brand' });
});

test('a pill matches any pill token, whatever number either one uses', () => {
  const page = rendered(['999px', '9999px', '1000px'], []);
  for (const pill of [{ radius: { round: px('9999px') } }, { radius: { x: px('999px') } }, { radius: { full: px('100px') } }, { rounded: { pill: px('624.9375rem') } }, { shape: { full: px('9999px') } }]) {
    assert.deepEqual(suggestions(page, { ...pill }), {}, JSON.stringify(pill));
  }
});

test('a pill is never pointed at an ordinary radius, nor an ordinary radius at a pill', () => {
  const page = rendered(['999px', '8px', '900px'], []);
  assert.deepEqual(suggestions(page, { radius: { xl: px('800px') } }), { '999px': null, '8px': null, '900px': 'radius.xl' });
  assert.deepEqual(suggestions(page, { radius: { full: px('9999px'), pill: px('10px') } }), { '8px': null, '900px': null });
  assert.deepEqual(suggestions(rendered(['999px'], []), { layout: { wide: px('1200px') } }), { '999px': null }, 'a page width is no pill');
});

test('a page width or a breakpoint never passes for a pill', () => {
  for (const width of [{ container: { full: px('1440px') } }, { layout: { full: px('1440px') } }, { size: { full: px('100px') } }, { breakpoint: { max: px('99999px') } }]) {
    assert.deepEqual(suggestions(rendered(['9999px'], []), { ...width }), { '9999px': null }, JSON.stringify(width));
  }
});

test('small differences between ordinary radii are still reported', () => {
  assert.deepEqual(suggestions(rendered(['6px'], []), { radius: { md: px('5.44px') } }), { '6px': 'radius.md' });
});

test('a report without a suggestion says none and prints no distance', () => {
  const report = checkConformance(rendered([], ['13px']), TYPE_AND_SHAPE({ font: { h2: px('30px') } }));
  assert.match(generateConformanceMd(report), /\| Font size \| `13px` \| 1 \| none \| {2}\|/);
  assert.match(conformanceAnnotations(report, 'github')[0], /fontSize 13px seen 1×$/);
});

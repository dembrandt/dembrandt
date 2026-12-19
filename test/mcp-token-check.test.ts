import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_OFF_TOKEN_ROWS, tokenCheck } from '../lib/mcp/token-check.js';
import type { Extraction } from '../lib/mcp/options.js';

const page = (over: Record<string, unknown> = {}) => ({
  url: 'http://localhost:3000/',
  colors: { palette: [{ color: '#0000ff', normalized: '#0000ff', count: 5 }, { color: '#ff0000', normalized: '#ff0000', count: 2 }] },
  borderRadius: { values: [{ value: '8px', count: 4 }, { value: '7px', count: 1 }] },
  typography: { styles: [{ size: '16px', count: 9 }] },
  ...over,
}) as unknown as Extraction;

const COLORS = { brand: { $type: 'color', $value: '#0000ff' } };
const RADII = { radius: { md: { $type: 'dimension', $value: '8px' } } };

const check = (data: Extraction, tokens: Parameters<typeof tokenCheck>[1]) => {
  const report = tokenCheck(data, tokens);
  assert.ok(!('error' in report));
  return report;
};

test('only the values no token holds are listed, with the token to use when one is close', () => {
  const report = check(page(), [COLORS, RADII]);
  assert.deepEqual(report.offToken.map((r) => [r.category, r.value, r.nearest?.name]), [['color', '#ff0000', undefined], ['radius', '7px', 'radius.md']]);
  assert.equal(report.offTokenCount, 2);
});

test('a kind without tokens is named as unchecked, not reported as violations', () => {
  const report = check(page(), COLORS);
  assert.match(report.notChecked ?? '', /radius, fontSize/);
  assert.deepEqual(Object.keys(report.categories), ['color']);
  assert.ok(report.offToken.every((r) => r.category === 'color'));
});

test('a document without tokens is named and the rest still answer', () => {
  const report = check(page(), [COLORS, { a: 'b' }]);
  assert.match(report.skipped ?? '', /tokens\[1\]$/);
  assert.equal(report.categories.color?.tokens, 1);
  const none = tokenCheck(page(), [{ a: 'b' }, { c: 'd' }]);
  assert.ok('error' in none);
});

test('a length named after text is not a font size, and a font size named by size is', () => {
  const px = (value: string) => ({ $type: 'dimension', $value: value });
  const report = check(page(), [COLORS, { spacing: { text: px('12px'), body: px('14px') }, text: { lineHeight: px('24px') } }]);
  assert.match(report.notChecked ?? '', /fontSize/);
  const sizes = [{ text: { size: px('16px') } }, { container: { fontSize: { sm: px('16px') } } }, { fontSizes: { containerTitle: px('16px') } }, { typography: { newsletter: { size: px('16px') } } }, { typography: { size: { md: px('16px') } } }, { grid: { header: { $type: 'fontSize', $value: '16px' } } }];
  for (const doc of sizes) assert.equal(check(page(), doc).categories.fontSize?.offToken, 0, JSON.stringify(doc));
});

test('a colour that cannot be read is named', () => {
  const wide = { $type: 'color', $value: { colorSpace: 'prophoto-rgb', components: [0.1, 0.2, 0.3] } };
  const mixed = check(page(), [COLORS, { wide }]);
  assert.match(mixed.unreadable ?? '', /wide$/);
  assert.equal('skipped' in mixed, false);
  const only = tokenCheck(page(), { wide });
  assert.ok('error' in only && /colour space/.test(only.error));
  const named = { $type: 'color', $value: { colorSpace: 'RGB', components: [0, 0, 1] } };
  assert.equal(check(page(), { named }).offToken.some((r) => r.value === '#0000ff'), false);
});

test('a long list keeps the most used values and gives the total', () => {
  const values = Array.from({ length: MAX_OFF_TOKEN_ROWS + 5 }, (_, i) => ({ value: `${i + 20}px`, count: i + 1 }));
  const report = check(page({ borderRadius: { values } }), RADII);
  assert.equal(report.offToken.length, MAX_OFF_TOKEN_ROWS);
  assert.equal(report.offTokenCount, values.length);
  assert.match(report.truncated ?? '', new RegExp(`of ${values.length}`));
});

test('spacing tokens never stand in for radii or font sizes', () => {
  const report = check(page(), { ...COLORS, spacing: { $type: 'dimension', sm: { $value: '16px' }, md: { $value: '24px' } } });
  assert.match(report.notChecked ?? '', /radius, fontSize/);
  assert.deepEqual(report.offToken.map((r) => r.category), ['color']);
});

test('unnamed dimensions still answer for radii', () => {
  const report = check(page(), { ...COLORS, shape: { $type: 'dimension', md: { $value: '8px' } } });
  assert.equal(report.offToken.find((r) => r.category === 'radius')?.nearest?.name, 'shape.md');
});

test('an alias resolves in the other documents, and its own document wins', () => {
  const primitives = { p: { $type: 'color', violet: { $value: '#ff0000' } } };
  assert.equal(check(page(), [primitives, { brand: { $type: 'color', $value: '{p.violet}' } }, COLORS]).offToken.length, 0);
  const own = { p: { $type: 'color', violet: { $value: '#00ff00' } }, brand: { $type: 'color', $value: '{p.violet}' } };
  assert.equal(check(page(), [own, COLORS]).offToken[0].value, '#ff0000');
});

test('a run without values of a kind is not reported as clean', () => {
  assert.match(check(page({ colors: undefined }), COLORS).notMeasured ?? '', /color/);
});

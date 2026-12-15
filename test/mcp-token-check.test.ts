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

test('only the values no token holds are listed, with the token to use', () => {
  const report = check(page(), [COLORS, RADII]);
  assert.deepEqual(report.offToken.map((r) => [r.category, r.value, r.nearest?.name]), [['color', '#ff0000', 'brand'], ['radius', '7px', 'radius.md']]);
  assert.equal(report.offTokenCount, 2);
});

test('a kind without tokens is named as unchecked, not reported as violations', () => {
  const report = check(page(), COLORS);
  assert.match(report.notChecked ?? '', /radius, fontSize/);
  assert.deepEqual(Object.keys(report.categories), ['color']);
  assert.ok(report.offToken.every((r) => r.category === 'color'));
});

test('a document without tokens is an error that says which one', () => {
  const report = tokenCheck(page(), [COLORS, { a: 'b' }]);
  assert.ok('error' in report);
  assert.match(report.error, /^tokens\[1\] holds no/);
});

test('a long list keeps the most used values and gives the total', () => {
  const values = Array.from({ length: MAX_OFF_TOKEN_ROWS + 5 }, (_, i) => ({ value: `${i + 20}px`, count: i + 1 }));
  const report = check(page({ borderRadius: { values } }), RADII);
  assert.equal(report.offToken.length, MAX_OFF_TOKEN_ROWS);
  assert.equal(report.offTokenCount, values.length);
  assert.match(report.truncated ?? '', new RegExp(`of ${values.length}`));
});

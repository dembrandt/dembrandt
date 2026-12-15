import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leftOut, withWarnings } from '../lib/mcp/warnings.js';
import type { Extraction } from '../lib/mcp/options.js';

const run = (meta: Record<string, unknown>) => ({ url: 'https://x/', colors: { palette: [] }, meta }) as unknown as Extraction;

test('a slice says which extractor failed and what robots.txt disallows', () => {
  const data = run({ errors: [{ stage: 'colors', reason: 'boom' }], robotsWarnings: ['robots.txt disallows https://x/'] });
  const view = withWarnings({ colors: data.colors }, data) as { warnings: string[] };
  assert.equal(view.warnings.length, 2);
  assert.match(view.warnings[0], /robots\.txt disallows/);
  assert.match(view.warnings[1], /^colors could not be read.*boom$/);
});

test('a clean run and a whole extraction carry no extra field', () => {
  const clean = run({});
  assert.deepEqual(withWarnings({ a: 1 }, clean), { a: 1 });
  const whole = run({ errors: [{ stage: 'logo', reason: 'boom' }] });
  assert.equal(withWarnings(whole, whole), whole);
});

test('a page left out of a merge is named with its reason', () => {
  const data = run({});
  leftOut(data, 'https://x/gone', 'did not load');
  assert.deepEqual((withWarnings({}, data) as { warnings: string[] }).warnings, ['Page left out: https://x/gone: did not load']);
});

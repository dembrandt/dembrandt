import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromPage, leftOut, notReached, withWarnings } from '../lib/mcp/warnings.js';
import type { Extraction } from '../lib/mcp/options.js';

const run = (meta: Record<string, unknown>) => ({ url: 'https://x/', colors: { palette: [] }, meta }) as unknown as Extraction;

test('a slice says which extractor failed and what robots.txt disallows', () => {
  const data = run({ errors: [{ stage: 'colors', reason: 'boom' }], robotsWarnings: ['robots.txt disallows https://x/'] });
  const view = withWarnings({ colors: data.colors }, data) as { warnings: string[] };
  assert.equal(view.warnings.length, 2);
  assert.match(view.warnings[0], /robots\.txt disallows/);
  assert.match(view.warnings[1], /^Reading colors failed.*boom$/);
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

test('a rejected session and a failed pass reach the agent', () => {
  const data = run({ sessionWarnings: ['the saved session was not accepted'], degraded: ['dark-mode'] });
  const { warnings } = withWarnings({}, data) as { warnings: string[] };
  assert.equal(warnings[0], 'the saved session was not accepted');
  assert.match(warnings[1], /dark-mode pass failed/);
});

test('a failure on a crawled page names that page', () => {
  const page = fromPage(run({ errors: [{ stage: 'colors', reason: 'boom' }] }));
  assert.deepEqual(page.meta?.errors, [{ stage: 'colors', reason: 'on https://x/: boom' }]);
});

test('refused hosts are one warning with a few names and a count', () => {
  const data = run({ errors: [{ stage: 'page', reason: 'https://x/a: The page led the browser to 10.0.0.1, a local or private address.' }] });
  notReached(data, Array.from({ length: 500 }, (_, i) => `10.0.${i >> 8}.${i & 255}`));
  const { warnings } = withWarnings({}, data) as { warnings: string[] };
  assert.equal(warnings.length, 2);
  assert.match(warnings[1], /10\.0\.0\.0, 10\.0\.0\.2, .* and 494 more$/);
  const clean = run({});
  notReached(clean, []);
  assert.deepEqual(withWarnings({ a: 1 }, clean), { a: 1 });
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachDom, takeDom } from '../lib/dom/sidecar.js';

test('the snapshot travels beside the result, never inside its JSON', () => {
  const result = { url: 'https://example.test/', colors: {} };
  attachDom(result, 'dom:\n  - body\n');
  assert.equal(JSON.stringify(result), '{"url":"https://example.test/","colors":{}}');
  assert.deepEqual(Object.keys(result), ['url', 'colors']);
  assert.equal(takeDom(result), 'dom:\n  - body\n');
});

test('a snapshot is taken once, and a result without one gives none', () => {
  const result = {};
  attachDom(result, 'dom:\n');
  takeDom(result);
  assert.equal(takeDom(result), undefined);
  assert.equal(takeDom({}), undefined);
});

test('a merged result made from the first page does not carry its snapshot', () => {
  const first = { url: 'a' };
  attachDom(first, 'dom:\n');
  const merged = { ...first, pages: 2 };
  assert.equal(takeDom(merged), undefined);
  assert.equal(takeDom(first), 'dom:\n');
});

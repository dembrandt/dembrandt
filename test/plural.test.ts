import { test } from 'node:test';
import assert from 'node:assert/strict';
import { count } from '../lib/plural.js';

test('count: one takes the singular, zero, many and missing take the plural', () => {
  assert.equal(count(1, 'style'), '1 style');
  assert.equal(count(0, 'style'), '0 styles');
  assert.equal(count(3, 'style'), '3 styles');
  assert.equal(count(undefined, 'style'), '0 styles');
});

test('count: an irregular plural is given explicitly', () => {
  assert.equal(count(1, 'radius', 'radii'), '1 radius');
  assert.equal(count(2, 'radius', 'radii'), '2 radii');
});

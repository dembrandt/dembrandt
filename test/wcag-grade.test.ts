import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gradeContrast } from '../lib/colors.js';

test('gradeContrast rounds to two places and refuses an unreadable colour', () => {
  assert.deepEqual(gradeContrast('#777777', '#ffffff', false), { ratio: 4.48, aa: false, aaLarge: true, aaa: false, large: false, requiredAA: 4.5, passAA: false, passAAA: false });
  assert.equal(gradeContrast('rgb(0, 0, 0)', 'rgba(255,255,255,1)')?.ratio, 21);
  assert.equal(gradeContrast('nonsense', '#ffffff'), null);
});

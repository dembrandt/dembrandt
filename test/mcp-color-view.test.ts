import { test } from 'node:test';
import assert from 'node:assert/strict';
import { colorView } from '../lib/mcp/color-view.js';
import type { Extraction } from '../lib/mcp/options.js';

const run = (colors: Record<string, unknown>, rest: Record<string, unknown> = {}) => ({ url: 'https://x/', colors, ...rest }) as unknown as Extraction;
const COLORS = {
  semantic: { primary: '#533afd' },
  palette: [{ normalized: '#533afd', tokens: ['--brand'] }],
  cssVariables: { '--brand': { value: '#533afd' }, '--ink': { value: '#061b31' } },
  occurrences: [{ hex: '#533afd' }],
  detected: [],
};

test('colorView keeps roles and palette and counts what it leaves out', () => {
  const view = colorView(run(COLORS));
  assert.deepEqual(view.colors, { semantic: COLORS.semantic, palette: COLORS.palette });
  assert.deepEqual('omitted' in view && view.omitted, { cssVariables: 2, occurrences: 1 });
  assert.equal(Object.keys(COLORS).length, 5, 'the stored run was changed');
});

test('colorView returns everything with full, and contrast whenever it was measured', () => {
  assert.deepEqual(colorView(run(COLORS), true), { url: 'https://x/', colors: COLORS });
  assert.deepEqual(colorView(run(COLORS, { wcag: [{ ratio: 7 }] })).wcag, [{ ratio: 7 }]);
});

test('colorView announces nothing when nothing was left out', () => {
  assert.deepEqual(colorView(run({ palette: [] })), { url: 'https://x/', colors: { palette: [] } });
});

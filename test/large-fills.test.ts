import assert from 'node:assert/strict';
import { test } from 'node:test';
import { largeFills } from '../lib/extractors/large-fills.js';
import { computeDrift } from '../lib/drift.js';
import type { BrandingResult } from '../lib/types.js';

const screen = 1920 * 1080;
const fill = (hex: string, share: number, more = {}) => ({ hex, paints: 'fill', count: 1, area: screen * share, state: null, ...more });
const entry = (hex: string) => ({ color: hex, normalized: hex, count: 40, confidence: 'high' as const });
const names = (rows: ReturnType<typeof fill>[], palette = [entry('#ffffff'), entry('#333333')]) => largeFills(rows, palette, screen).map((c) => c.normalized);

test('a colour that fills a quarter of the screen on a few elements joins the palette', () => {
  assert.deepEqual(names([fill('#ffcc00', 0.15), fill('#ffcc00', 0.15), fill('#a51728', 0.1)]), ['#ffcc00']);
});

test('a large fill that looks like a palette colour, or is not a resting fill, adds nothing', () => {
  assert.deepEqual(names([fill('#fafafa', 2), fill('#ffcc00', 1, { state: 'hover' }), fill('#ffcc00', 1, { paints: 'text' })]), []);
  assert.deepEqual(names([fill('#ffcc00', 2), fill('#fecb02', 1)]), ['#ffcc00']);
});

test('a large fill is no drift against a baseline made before they were listed', () => {
  const base = { url: 'https://example.com', colors: { semantic: {}, palette: [entry('#333333')], cssVariables: {} } } as unknown as BrandingResult;
  const now = { ...base, colors: { ...base.colors, palette: [...base.colors.palette, ...largeFills([fill('#ffcc00', 1)], base.colors.palette, screen)] } };
  assert.equal(now.colors.palette.length, 2);
  assert.equal(computeDrift(base, now).score, 0);
});

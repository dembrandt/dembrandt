import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { toDtcgTokens } from '../lib/formatters/dtcg.js';
import { terrazzo } from './helpers/terrazzo-build.js';

const PAGE = {
  url: 'https://example.test/',
  colors: {
    semantic: { primary: '#ff0000', text: '#000000' },
    palette: [{ color: '#ff0000', confidence: 'high', count: 9 }, { color: 'rgba(0, 0, 0, 0.5)', confidence: 'high', count: 4 }, { color: 'oklch(0.7 0.1 200)', confidence: 'high', count: 3 }],
  },
  typography: { styles: [
    { family: 'Inter', size: '48px', weight: 700, lineHeight: '1.1', context: 'heading', count: 3 },
    { family: 'Inter', size: '16px', weight: 400, lineHeight: '1.5', letterSpacing: '0.2px', context: 'body', count: 40 },
  ] },
  spacing: { commonValues: [{ px: '8px', count: 20 }, { px: '16px', count: 30 }] },
  borderRadius: { values: [{ value: '8px', confidence: 'high', count: 5 }] },
  borders: { combinations: [{ width: '1px', color: '#e5e7eb', confidence: 'high' }] },
  shadows: [{ shadow: '0px 1px 2px 0px rgba(0, 0, 0, 0.1), 0px 4px 8px 0px rgba(0, 0, 0, 0.2)', confidence: 'high' }],
} as never;

let css: Record<string, string>;
before(() => { css = terrazzo(toDtcgTokens(PAGE)); });
const valueOf = (part: string) => Object.entries(css).filter(([name]) => name.startsWith(`--${part}`)).map(([, value]) => value);

test('colors keep their value, their alpha and their name', () => {
  assert.equal(css['--color-semantic-primary'], 'rgb(100% 0% 0%)');
  assert.ok(valueOf('color-palette').includes('rgb(0% 0% 0% / 0.5)'), JSON.stringify(valueOf('color-palette')));
  assert.equal(valueOf('color-palette').length, 3);
});

test('sizes keep their unit', () => {
  assert.deepEqual(valueOf('spacing').sort(), ['16px', '8px']);
  assert.deepEqual(valueOf('radius'), ['8px']);
  assert.ok(valueOf('border-width').includes('1px'));
});

test('a text style arrives whole', () => {
  assert.equal(css['--typography-style-text-body-font-size'], '16px');
  assert.equal(css['--typography-style-text-body-line-height'], '1.5');
  assert.equal(css['--typography-style-text-body-letter-spacing'], '0.2px');
});

test('a shadow keeps both of its layers', () => {
  assert.equal(valueOf('shadow')[0].match(/rgb\(/g)?.length, 2, valueOf('shadow')[0]);
});

test('the export of a stored extraction builds', () => {
  const sample = JSON.parse(readFileSync(join(process.cwd(), 'test/fixtures/extraction-synthetic.sample.json'), 'utf8'));
  assert.ok(Object.keys(terrazzo(toDtcgTokens(sample))).length > 10);
});

test('a broken token file is refused, so a passing build means something', () => {
  assert.throws(() => terrazzo({ color: { $type: 'color', bad: { $value: { colorSpace: 'nope', components: [1] } } } }), /Terrazzo rejected/);
});

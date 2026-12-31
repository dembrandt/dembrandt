import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { toDtcgTokens } from '../lib/formatters/dtcg.js';
import { styleDictionary } from './helpers/style-dictionary-build.js';

const PAGE = {
  url: 'https://example.test/',
  colors: { semantic: { primary: '#ff0000' }, palette: [{ color: 'rgba(0, 0, 0, 0.5)', confidence: 'high', count: 4 }] },
  typography: { styles: [{ family: 'Open Sans', size: '1.5rem', weight: 400, lineHeight: '1.5', letterSpacing: '-0.135px', context: 'body', count: 40 }] },
  spacing: { commonValues: [{ px: '8px', count: 20 }] },
  shadows: [{ shadow: '0px 1px 2px 0px rgba(0, 0, 0, 0.1), 0px 4px 8px 0px rgba(0, 0, 0, 0.2)', confidence: 'high' }],
} as never;

let built: ReturnType<typeof styleDictionary>;
before(() => { built = styleDictionary(toDtcgTokens(PAGE)); });
const has = (file: keyof typeof built, lines: string[]) => { for (const line of lines) assert.ok(built[file].includes(line), `${line}\n\n${built[file]}`); };

test('CSS keeps the letter spacing of a text style, and a shadow stays one usable value', () => {
  has('css', ['--color-semantic-primary: #ff0000;', '--spacing-spacing-1: 8px;', "--typography-style-text-body-font-family: 'Open Sans';", '--typography-style-text-body-letter-spacing: -0.135px;', '--shadow-shadow-1: 0px 1px 2px 0px rgb(0% 0% 0% / 0.1), 0px 4px 8px 0px rgb(0% 0% 0% / 0.2);']);
});

test('iOS gets pixels as points, not multiplied by 16', () => {
  has('swift', ['spacingSpacing1 = CGFloat(8)', 'typographyStyleTextBodyFontSize = CGFloat(24)', 'typographyStyleTextBodyFontFamily = "Open Sans"', 'colorSemanticPrimary = UIColor(red: 1.000, green: 0.000, blue: 0.000, alpha: 1)', 'shadowShadow12Blur = CGFloat(8)']);
});

test('Android gets dp for sizes and sp for text', () => {
  has('kotlin', ['spacingSpacing1 = 8.dp', 'typographyStyleTextBodyFontSize = 24.sp', 'typographyStyleTextBodyLetterSpacing = -0.135.sp', 'colorSemanticPrimary = Color(0xffff0000)', 'shadowShadow12Blur = 8.dp']);
});

test('no platform prints an object for a stored extraction', () => {
  const sample = JSON.parse(readFileSync(join(process.cwd(), 'test/fixtures/extraction-synthetic.sample.json'), 'utf8'));
  for (const file of Object.values(styleDictionary(toDtcgTokens(sample)))) assert.doesNotMatch(file, /\[object Object\]|undefined|NaN/);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SHADCN_SLOTS, collectShadcnSlots, generateShadcnRegistryItem, generateShadcnTheme, type ShadcnInput } from '../lib/formatters/shadcn.js';
import type { ExtractionMeta } from '../lib/types.js';

const DARK_PAGE = {
  url: 'https://example.test/',
  colors: {
    semantic: { background: '#06090f', text: '#e2ecef', primary: '#ea580c', accent: '#38bdf8' },
    palette: [
      { color: '#06090f', normalized: '#06090f', role: 'surface', onColor: '#ffffff' },
      { color: '#ffffff', normalized: '#ffffff', role: 'surface', onColor: '#000000' },
      { color: '#141a24', normalized: '#141a24', role: 'surface', onColor: '#e2ecef' },
      { color: '#ea580c', normalized: '#ea580c', role: 'accent', onColor: '#000000' },
      { color: '#38bdf8', normalized: '#38bdf8', role: 'accent', onColor: '#000000' },
    ],
  },
  borders: { combinations: [{ color: 'rgb(36, 36, 36)', count: 45 }] },
  borderRadius: { values: [{ value: '0px 2px 2px 0px', confidence: 'high' }, { value: '8px', confidence: 'high' }] },
  components: {
    badges: { all: [{ backgroundColor: 'rgba(255, 255, 255, 0.05)', color: '#c0c4cc' }] },
    inputs: {
      text: [{ states: {
        default: { border: '1px solid rgb(205, 206, 216)' },
        focus: { boxShadow: 'rgba(39, 107, 218, 0.2) 0px 0px 4px 4px' },
      } }],
    },
  },
} as never;

test('a slot with no observed value is left out entirely', () => {
  const slots = collectShadcnSlots(DARK_PAGE);
  assert.equal(slots.popover, undefined);
  assert.equal(slots.destructive, undefined);
  assert.equal(slots.secondary, undefined);
});

test('the omitted slots are named in the header so the file is not read as complete', () => {
  const css = generateShadcnTheme(DARK_PAGE);
  assert.match(css, /13 of 18 slots were observed/);
  assert.match(css, /left to shadcn defaults:.*popover/);
});

test('a card never lands at the far end of the lightness scale from the page', () => {
  const slots = collectShadcnSlots(DARK_PAGE);
  assert.notEqual(slots.card, '#ffffff', 'a white card on a near-black page is not a measurement');
  assert.equal(slots.card, '#141a24');
  assert.equal(slots['card-foreground'], '#e2ecef');
});

test('a translucent value is written as the colour it shows on the page', () => {
  const css = generateShadcnTheme(DARK_PAGE, { format: 'hex' });
  assert.match(css, /--muted: #12151b;/);
  assert.match(css, /--ring: #0d1d38;/);
  assert.doesNotMatch(css, /rgba/);
});

test('a translucent value keeps its alpha when the page colour is unknown', () => {
  const css = generateShadcnTheme({ borders: { combinations: [{ color: 'rgba(0, 0, 0, 0.25)' }] } });
  assert.match(css, /--border: rgba\(0, 0, 0, 0\.25\);/);
});

test('text that cannot be read on the page colour is left out with it, and the header says so', () => {
  const pair = (background: string, text: string) => generateShadcnTheme({ colors: { semantic: { background, text, primary: '#828fff' }, palette: [] } } as never);
  const css = pair('rgb(255, 255, 255)', 'rgb(247, 248, 248)');
  assert.doesNotMatch(css, /--(color-)?(background|foreground):/);
  assert.match(css, /--primary: /);
  assert.match(css, /3 of 18 slots were observed/);
  assert.match(css, /cannot be read on it: background, foreground/);
  assert.match(pair('#ffffff', '#767676'), /--foreground: /);
  assert.doesNotMatch(pair('#ffffff', 'rgba(119, 119, 119, 0.6)'), /--foreground:/);
});

test('opaque values are written in oklch, the notation shadcn itself uses', () => {
  const css = generateShadcnTheme(DARK_PAGE);
  assert.match(css, /--primary: oklch\(/);
  assert.match(css, /--background: oklch\(/);
});

test('radius takes a single length, never a multi-corner shorthand', () => {
  const css = generateShadcnTheme(DARK_PAGE);
  assert.match(css, /--radius: 8px;/);
  assert.doesNotMatch(css, /--radius: 0px 2px/);
});

test('radius is the length the page uses most, not the smallest one it has', () => {
  const css = generateShadcnTheme({
    borderRadius: { values: [
      { value: '1px', confidence: 'high', count: 31 },
      { value: '4px', confidence: 'high', count: 141 },
      { value: '6px', confidence: 'high', count: 116 },
    ] },
  } as never);
  assert.match(css, /--radius: 4px;/);
});

test('radius is never a pill or a circle, however often the page draws them', () => {
  const radii = (...values: Array<[string, number]>) => generateShadcnTheme({ borderRadius: { values: values.map(([value, count]) => ({ value, count, confidence: 'high' })) } });
  assert.match(radii(['999px', 157], ['50%', 22], ['16px', 20]), /--radius: 16px;/);
  assert.doesNotMatch(radii(['9999px', 151], ['50%', 18]), /--radius/);
});

test('the radius ladder never goes negative on a small base', () => {
  const css = generateShadcnTheme({
    borderRadius: { values: [{ value: '1px', confidence: 'high', count: 31 }] },
  } as never);
  assert.match(css, /--radius-sm: max\(0px, calc\(var\(--radius\) - 4px\)\);/);
  assert.doesNotMatch(css, /--radius-sm: calc\(var\(--radius\) - 4px\);/);
});

test('the @theme inline block maps every slot that was written, and nothing else', () => {
  const css = generateShadcnTheme(DARK_PAGE);
  const [, mapping] = css.split('@theme inline {');
  assert.ok(mapping, 'the mapping block is required or the file does nothing');
  assert.match(mapping, /--color-primary: var\(--primary\);/);
  assert.doesNotMatch(mapping, /--color-popover:/);
  assert.match(mapping, /--radius-lg: var\(--radius\);/);
});

test('a dark-mode run writes the .dark block instead of :root', () => {
  const meta: Pick<ExtractionMeta, 'flags'> = { flags: { darkMode: true } };
  const dark = generateShadcnTheme({ ...(DARK_PAGE as ShadcnInput), meta });
  assert.match(dark, /^\.dark \{/m);
  assert.doesNotMatch(dark, /^:root \{/m);
});

test('a dark-mode run that could not read the dark theme stays under :root', () => {
  const meta = { flags: { darkMode: true }, degraded: ['dark-mode'] };
  const css = generateShadcnTheme({ ...(DARK_PAGE as ShadcnInput), meta });
  assert.match(css, /^:root \{/m);
  assert.doesNotMatch(css, /^\.dark \{/m);
});

test('an empty extraction produces a file with no slots rather than throwing', () => {
  const css = generateShadcnTheme({} as never);
  assert.match(css, /0 of 18 slots were observed/);
  assert.match(css, /:root \{\n\}/);
});

test('every slot the collector can emit is a name shadcn knows', () => {
  const slots = collectShadcnSlots(DARK_PAGE);
  for (const name of Object.keys(slots)) {
    assert.ok((SHADCN_SLOTS as readonly string[]).includes(name), `${name} is not a shadcn slot`);
  }
});

const FONTS = { typography: { styles: [
  { context: 'display', family: 'Fancy Display' },
  { context: 'body', family: 'Inter', fallbacks: 'Inter Fallback, system-ui' },
  { context: 'mono', family: 'JetBrains Mono' },
] } };

test('the fonts are the text font and the code font, not the headline font', () => {
  const css = generateShadcnTheme({ ...(DARK_PAGE as ShadcnInput), ...FONTS });
  assert.match(css, /--font-sans: Inter, "Inter Fallback", system-ui, sans-serif;/);
  assert.match(css, /--font-mono: "JetBrains Mono", monospace;/);
  assert.doesNotMatch(css, /Fancy/);
  assert.doesNotMatch(generateShadcnTheme(DARK_PAGE), /--font-/);
});

test('the text font is the one most text uses, not the largest', () => {
  const styles = [{ context: 'body', family: 'Quote Serif', size: '32px', count: 2 }, { context: 'body', family: 'Inter', size: '18px', count: 5 }, { context: 'body', family: 'Inter', size: '14px', count: 40 }];
  assert.match(generateShadcnTheme({ typography: { styles } } as never), /--font-sans: Inter, sans-serif;/);
});

test('a serif text font falls back to a serif', () => {
  const css = (family: string) => generateShadcnTheme({ typography: { styles: [{ context: 'body', family }] } } as never);
  assert.match(css('Georgia'), /--font-sans: Georgia, serif;/);
  assert.match(css('PT Sans Serif'), /--font-sans: "PT Sans Serif", sans-serif;/);
});

test('a dark-only file names the fonts for the whole page', () => {
  const css = generateShadcnTheme({ ...(DARK_PAGE as ShadcnInput), ...FONTS }, { dark: true });
  const [root, dark] = [':root', '.dark'].map((at) => css.split(`\n${at} {`)[1].split('}')[0]);
  assert.match(root, /^\s*--font-sans: [^\n]*\n\s*--font-mono: [^\n]*\n$/);
  assert.doesNotMatch(dark, /--font/);
});

test('the registry item carries the same values as the css', () => {
  const page = { ...(DARK_PAGE as ShadcnInput), ...FONTS };
  const css = generateShadcnTheme(page);
  const item = JSON.parse(generateShadcnRegistryItem(page));
  assert.equal(item.type, 'registry:theme');
  assert.equal(item.name, 'example-test-theme');
  assert.equal(item.cssVars.light.radius, '8px');
  assert.equal(item.cssVars.light.popover, undefined);
  for (const [name, value] of Object.entries({ ...item.cssVars.light, ...item.cssVars.theme })) {
    assert.ok(css.includes(`--${name}: ${value};`), `${name} differs from the css`);
  }
});

test('a dark run installs under dark and leaves the light theme alone', () => {
  const { cssVars } = JSON.parse(generateShadcnRegistryItem(DARK_PAGE, { dark: true }));
  assert.deepEqual(Object.keys(cssVars), ['dark']);
});

const THEMES = { light: { background: '#ffffff', foreground: '#111111', primary: '#ea580c' }, dark: { background: '#06090f', foreground: '#e2ecef', border: '#242424' } };

test('a run that measured both themes writes both blocks, each with its own values', () => {
  const page = { ...(DARK_PAGE as ShadcnInput), ...FONTS, themes: THEMES };
  const css = generateShadcnTheme(page, { format: 'hex' });
  const [root, dark] = [':root', '.dark'].map((at) => css.split(`\n${at} {`)[1].split('}')[0]);
  assert.match(root, /--background: #ffffff;[^]*--font-sans:[^]*/);
  assert.match(root, /--radius: 8px;/);
  assert.doesNotMatch(root, /--border/);
  assert.match(dark, /--background: #06090f;[^]*--border: #242424;/);
  assert.doesNotMatch(dark, /--radius|--font|--primary/);
  assert.match(css, /--color-primary: var\(--primary\);[^]*--color-border: var\(--border\);/);
  const { cssVars } = JSON.parse(generateShadcnRegistryItem(page, { format: 'hex' }));
  assert.equal(cssVars.light.background, '#ffffff');
  assert.equal(cssVars.dark.background, '#06090f');
});

test('a page without a dark theme gets no .dark block, and the file says so', () => {
  const css = generateShadcnTheme({ themes: { light: THEMES.light }, meta: { flags: { darkMode: true } } });
  assert.doesNotMatch(css, /^\.dark/m);
  assert.match(css, /looks the same in dark mode/);
});

test('a badge whose text cannot be read on the page gives no muted pair, since shadcn puts muted text there', () => {
  const css = (color: string) => generateShadcnTheme({
    colors: { semantic: { background: '#ffffff', text: '#111111' }, palette: [] },
    components: { badges: { all: [{ backgroundColor: '#0c7bb3', color }] } },
  } as never);
  assert.doesNotMatch(css('#ffffff'), /--(color-)?muted/);
  assert.match(css('#ffffff'), /cannot be read on the page: muted, muted-foreground/);
  assert.match(css('#666666'), /--muted-foreground: /);
});

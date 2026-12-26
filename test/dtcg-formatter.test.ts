import { describe, it, expect } from './_vitest-shim.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { toDtcgTokens } from '../lib/formatters/dtcg.js';
import { validateTokensObject } from '../lib/dtcg/validate.js';
import { SCHEMA_VERSION } from '../lib/version.js';
import { checkConformance, readTokenDocument } from '../lib/token-conformance.js';

/**
 * End-to-end guard: the DTCG formatter's own output must satisfy the DTCG
 * validator. The validator does not run at extraction time (index.ts emits
 * toDtcgTokens output unchecked), so this is the only gate that catches a
 * formatter regression emitting a malformed token.
 *
 * The fixture is a small synthetic extraction, not a saved real crawl: it is
 * hand-built to exercise all six exporters (color, typography, spacing, radius,
 * border, shadow) in a few dozen lines, so it stays readable and is trivially
 * edited when the contract changes. Any new token type the formatter emits is
 * covered here as long as the fixture exercises it.
 */

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), '../../test/fixtures');

function loadFixture(name) {
  return JSON.parse(readFileSync(join(fixturesDir, name), 'utf8'));
}

const FIXTURE = 'extraction-synthetic.sample.json';

describe('DTCG formatter output is spec-valid', () => {
  it(`${FIXTURE} is pinned to the current output contract`, () => {
    // A fixture from an older schema would validate a historical extraction
    // shape, not what the formatter sees today. Fail loudly when it drifts so
    // the fixture gets updated instead of silently rotting.
    const fixture = loadFixture(FIXTURE);
    expect(fixture.meta.schemaVersion).toBe(SCHEMA_VERSION);
  });

  it(`${FIXTURE} -> toDtcgTokens -> validateTokensObject passes`, () => {
    const tokens = toDtcgTokens(loadFixture(FIXTURE));
    const result = validateTokensObject(tokens);
    // join() surfaces the actual validator errors in the failure message.
    expect(result.errors.join('; ')).toBe('');
    expect(result.valid).toBe(true);
  });

  it('exercises all six exporters', () => {
    const tokens = toDtcgTokens(loadFixture(FIXTURE));
    for (const group of ['color', 'typography', 'spacing', 'radius', 'border', 'shadow']) {
      // present means the exporter ran and emitted at least one token group
      expect(typeof tokens[group]).toBe('object');
    }
  });

  it('reads a computed shadow instead of mistaking its colour for an offset', () => {
    const tokens = toDtcgTokens(loadFixture(FIXTURE));
    const single = tokens.shadow['shadow-1'].$value;
    expect(single.offsetY.value).toBe(1);
    expect(single.blur.value).toBe(3);
    expect(single.color.hex).toBe('#000000');
    expect(single.color.alpha).toBe(0.2);
  });

  it('keeps every layer of a multi-layer shadow', () => {
    const tokens = toDtcgTokens(loadFixture(FIXTURE));
    const layers = tokens.shadow['shadow-2'].$value;
    expect(layers).toHaveLength(2);
    expect(layers[0].offsetY.value).toBe(10);
    expect(layers[0].spread.value).toBe(-3);
    expect(layers[1].blur.value).toBe(6);
  });

  it('reads a named shadow colour', () => {
    const fixture = loadFixture(FIXTURE);
    fixture.shadows = [{ shadow: '0 2px red', confidence: 'high' }];
    const tokens = toDtcgTokens(fixture);
    const value = tokens.shadow['shadow-1'].$value;
    expect(value.color.hex).toBe('#ff0000');
    expect(value.color.components).toHaveLength(3);
    expect(validateTokensObject(tokens).valid).toBe(true);
  });
});

describe('typography letter spacing', () => {
  it('reads the extractor field, not the DTCG name', () => {
    const fixture = loadFixture(FIXTURE);
    delete fixture.typography.styles[0].letterSpacing;
    fixture.typography.styles[0].spacing = '0.05em';
    const tokens = toDtcgTokens(fixture);
    expect(JSON.stringify(tokens.typography)).toContain('"letterSpacing":{"value":0.05,"unit":"rem"}');
  });
});

describe('typography styles', () => {
  const style = (context, px, count, extra = {}) => ({
    context, family: 'Inter', size: `${px}px (${(px / 16).toFixed(2)}rem)`, weight: 400, lineHeight: '1.50', spacing: null, count, ...extra,
  });
  const exported = (styles) => {
    const result = { ...loadFixture(FIXTURE), typography: { styles, sources: {} } };
    const tokens = toDtcgTokens(result);
    expect(validateTokensObject(tokens).errors.join('; ')).toBe('');
    return { result, tokens, styles: tokens.typography.style ?? {} };
  };
  const size = (token) => token.$value.fontSize.value;

  it('keeps every size when a page has more than ten styles and repeated contexts', () => {
    const { result, tokens, styles } = exported([
      ...[96, 80, 72, 64, 60].map((px) => style('display', px, 1)),
      ...[52, 40, 30].map((px) => style('text', px, 2)),
      style('heading-2', 40, 3), style('heading-2', 30, 5), style('body', 16, 40), style('body', 18, 9),
      style('link', 14, 20), style('ui', 13.6, 8), style('caption', 12, 6),
    ]);
    expect(Object.keys(styles)).toHaveLength(15);
    const report = checkConformance(result, readTokenDocument(tokens, 'self'));
    expect(report.categories.fontSize.checked).toBe(13);
    expect(report.categories.fontSize.offToken).toBe(0);
  });

  it('gives the plain name to the most used style and names the others by size and weight', () => {
    const { styles } = exported([style('body', 18, 2), style('body', 16, 40), style('ui', 13.6, 1), style('ui', 14, 3, { weight: 600 }), style('ui', 14, 1)]);
    assert.deepEqual(Object.keys(styles), ['text-body-18px-400', 'text-body', 'text-ui-14px-400', 'text-ui', 'text-ui-13-6px-400']);
    expect(size(styles['text-body'])).toBe(16);
    expect(styles['text-ui'].$value.fontWeight).toBe(600);
  });

  it('keeps two styles that share context, size and weight, and drops an identical one', () => {
    const { styles } = exported([
      style('link', 16, 9), style('link', 14, 3), style('link', 14, 2, { spacing: '1px' }), style('link', 14, 1, { transform: 'uppercase' }),
    ]);
    assert.deepEqual(Object.keys(styles), ['text-link', 'text-link-14px-400', 'text-link-14px-400-2']);
    expect(styles['text-link-14px-400-2'].$value.letterSpacing.value).toBe(1);
  });

  it('names do not depend on the order of the input', () => {
    const input = [style('body', 18, 2), style('body', 16, 40), style('body', 14, 2), style('link', 14, 7)];
    assert.deepEqual(exported([...input].reverse()).styles, exported(input).styles);
  });

  it('only the plain name follows usage: the others keep their name when counts change', () => {
    const names = (a, b) => {
      const { styles } = exported([style('body', 16, 50), style('body', 14, a), style('body', 14, b, { lineHeight: '1.20' })]);
      return Object.fromEntries(Object.keys(styles).map((name) => [name, styles[name].$value.lineHeight]));
    };
    assert.deepEqual(names(3, 2), names(2, 3));
  });

  it('leaves out text with no size, which nobody can see', () => {
    const { result, tokens, styles } = exported([style('body', 16, 5), style('link', 0, 30, { lineHeight: 'Infinity' })]);
    assert.deepEqual(Object.keys(styles), ['text-body']);
    assert.deepEqual(checkConformance(result, readTokenDocument(tokens, 'self')).categories.fontSize, { checked: 1, offToken: 0, tokens: 1 });
  });

  it('reads a saved run whose styles carry no count', () => {
    const { styles } = exported([style('body', 18, undefined), style('body', 16, undefined)]);
    assert.deepEqual(Object.keys(styles), ['text-body', 'text-body-16px-400']);
  });
});

describe('border radius', () => {
  it('does not turn a per-corner radius into a uniform token', () => {
    const tokens = toDtcgTokens({ ...loadFixture(FIXTURE), borderRadius: { values: [
      { value: '10px 10px 0px 0px', count: 50, confidence: 'high' }, { value: '8px', count: 20, confidence: 'high' },
    ] } });
    assert.deepEqual(Object.keys(tokens.radius).map((name) => tokens.radius[name].$value.value), [8]);
  });
});

describe('DTCG colors are the measured ones', () => {
  const COLORS: [string, string, number | undefined][] = [
    ['oklab(0.999994 0.0000455678 0.0000200868 / 0.08)', '#ffffff', 0.08],
    ['oklch(0.623 0.214 259.8)', '#2b7fff', undefined],
    ['color(srgb 0.2 0.4 1 / 0.5)', '#3366ff', 0.5],
    ['rgb(56 189 248 / 50%)', '#38bdf8', 0.5],
    ['rgba(56.4, 189, 248, 0.25)', '#38bdf8', 0.25],
    ['#38bdf880', '#38bdf8', 0.502],
    ['#3bf8', '#33bbff', 0.533],
    ['rgb(56, 189, 248)', '#38bdf8', undefined],
  ];
  for (const [color, hex, alpha] of COLORS) it(`keeps ${color} in the palette, borders and shadows`, () => {
    const tokens = toDtcgTokens({
      colors: { semantic: {}, palette: [{ color, confidence: 'high' }] },
      borders: { combinations: [{ width: '1px', style: 'solid', color, confidence: 'high' }] },
      shadows: [{ shadow: `${color} 0px 1px 2px 0px`, confidence: 'high' }],
    } as never);
    for (const value of [tokens.color.palette['palette-1'].$value, tokens.border.color['border-color-1'].$value, tokens.shadow['shadow-1'].$value.color]) {
      assert.deepEqual([value.hex, value.alpha], [hex, alpha]);
    }
    expect(validateTokensObject(tokens).valid).toBe(true);
  });

  it('leaves out and names a color it cannot read', () => {
    const tokens = toDtcgTokens({ colors: { semantic: { primary: 'color(from red srgb r g b)' }, palette: [{ color: '#112233', confidence: 'high' }] } } as never);
    assert.equal(tokens.color.semantic, undefined);
    assert.deepEqual(tokens.$extensions['com.dembrandt'].skippedColors, ['color(from red srgb r g b)']);
    expect(validateTokensObject(tokens).valid).toBe(true);
  });

  it('marks a line height nobody measured', () => {
    const style = { context: 'body', family: 'Inter', weight: 400, count: 3 };
    const tokens = toDtcgTokens({ typography: { styles: [{ ...style, size: '16px', lineHeight: null }, { ...style, size: '14px', lineHeight: '1.50' }] } } as never);
    const marks = Object.values<ReturnType<typeof toDtcgTokens>>(tokens.typography.style).map((t) => [t.$value.fontSize.value, t.$extensions?.['com.dembrandt'].assumed]);
    assert.deepEqual(marks, [[16, ['lineHeight']], [14, undefined]]);
    expect(validateTokensObject(tokens).valid).toBe(true);
  });
});

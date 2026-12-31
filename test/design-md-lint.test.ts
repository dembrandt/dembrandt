import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { lint } from '@google/design.md/linter';
import { generateDesignMd, DESIGN_MD_TARGET_SPEC } from '../lib/formatters/markdown.js';

/**
 * DESIGN.md is a format we do not own. markdown.test.ts asserts on the emitted
 * string, which proves the emitter writes what we told it to write; it cannot
 * prove the spec accepts it. These run the real upstream linter over real
 * emitter output, the same way tailwind-compile.test.ts runs the real Tailwind
 * compiler over the emitted theme.
 *
 * The failure this catches is the one that costs us most and announces itself
 * least: our export silently stops validating after an upstream spec change,
 * and the first person to notice is a user piping `--design-md` into
 * `npx @google/design.md lint`.
 *
 * The linter is pinned as a devDependency rather than fetched, so this runs
 * offline and deterministically. DESIGN_MD_TARGET_SPEC records which release
 * the emitter is known to satisfy; tools/design-md-check.mjs watches for a
 * newer one.
 */

const SPEC_CLI = fileURLToPath(new URL('./index.js', import.meta.resolve('@google/design.md')));

function sample(overrides: Record<string, unknown> = {}) {
  return {
    url: 'https://example.com',
    extractedAt: '2026-01-01T00:00:00.000Z',
    meta: { dembrandtVersion: '0.28.0' },
    colors: {
      semantic: { primary: '#1a73e8', background: '#ffffff', text: '#202124', accent: '#e8590c' },
      palette: [
        { color: '#1a73e8', normalized: '#1a73e8', count: 40, confidence: 'high' },
        { color: '#e8590c', normalized: '#e8590c', count: 12, confidence: 'medium' },
        { color: '#202124', normalized: '#202124', count: 80, confidence: 'high' },
      ],
      cssVariables: {},
    },
    typography: {
      styles: [
        { context: 'body', family: 'Inter', fallbacks: ['sans-serif'], size: '16px', weight: 400, lineHeight: '1.5' },
        { context: 'heading-1', family: 'Inter', size: '32px', weight: 700, letterSpacing: '-0.5px' },
      ],
      sources: {},
    },
    spacing: {
      scaleType: '8px',
      commonValues: [{ px: 8, display: '8px' }, { px: 16, display: '16px' }, { px: 24, display: '24px' }],
    },
    borderRadius: { values: [{ value: '4px', count: 20, confidence: 'high' }, { value: '8px', count: 10, confidence: 'high' }] },
    borders: {},
    shadows: [],
    components: {
      buttons: [{ text: 'Get started', backgroundColor: '#1a73e8', color: '#ffffff', borderRadius: '4px', padding: '12px 24px' }],
      inputs: [],
      links: [],
      badges: [],
    },
    breakpoints: [],
    iconSystem: [],
    frameworks: [],
    ...overrides,
  };
}

const errorsIn = (md: string) => {
  const result = lint(md) as { findings: Array<{ severity: string; message: string; path?: string }> };
  return result.findings.filter((f) => f.severity === 'error');
};

test('a full extraction emits a DESIGN.md the upstream spec accepts', () => {
  const errors = errorsIn(generateDesignMd(sample()));
  assert.deepEqual(
    errors,
    [],
    `emitted DESIGN.md failed spec ${DESIGN_MD_TARGET_SPEC}:\n${errors.map((e) => `  ${e.path ?? '-'}: ${e.message}`).join('\n')}`,
  );
});

/**
 * A real extraction is often partial: a site with no detectable radius, no
 * components, or a single colour. The emitter must degrade to a still-valid
 * document rather than to one that trips the spec's structural rules, since
 * those are exactly the sites a user is most likely to be debugging.
 */
test('a sparse extraction still emits a valid DESIGN.md', () => {
  const sparse = sample({
    borderRadius: { values: [] },
    spacing: { scaleType: 'unknown', commonValues: [] },
    components: { buttons: [], inputs: [], links: [], badges: [] },
    typography: { styles: [], sources: {} },
    colors: { semantic: { primary: '#1a73e8' }, palette: [], cssVariables: {} },
  });
  const errors = errorsIn(generateDesignMd(sparse));
  assert.deepEqual(
    errors,
    [],
    `sparse DESIGN.md failed spec ${DESIGN_MD_TARGET_SPEC}:\n${errors.map((e) => `  ${e.path ?? '-'}: ${e.message}`).join('\n')}`,
  );
});

/**
 * Token references are the part of the spec most likely to break silently: a
 * component pointing at a colour we renamed produces a document that still
 * parses. The linter resolves the symbol table, so an unresolved reference is
 * reported rather than shipped.
 */
test('component token references resolve against the emitted colour tokens', () => {
  const md = generateDesignMd(sample());
  const result = lint(md) as { findings: Array<{ severity: string; message: string }> };
  const unresolved = result.findings.filter(
    (f) => f.severity !== 'info' && /unresolved|unknown reference|not defined/i.test(f.message),
  );
  assert.deepEqual(unresolved, [], `unresolved token references:\n${unresolved.map((f) => `  ${f.message}`).join('\n')}`);
});


/** Keep the spec coverage grounded in complete saved extraction results. */
test('saved extraction fixtures emit valid DESIGN.md', () => {
  const directory = new URL('./fixtures/extractions/', import.meta.url);
  const fixtures = readdirSync(directory).filter((name) => name.endsWith('.json'));
  assert.ok(fixtures.length > 0, 'expected at least one saved extraction');
  for (const name of fixtures) {
    const data = JSON.parse(readFileSync(new URL(name, directory), 'utf8'));
    assert.deepEqual(errorsIn(generateDesignMd(data)), [], name);
  }
});

test('a see-through button keeps its alpha instead of turning solid', () => {
  const md = generateDesignMd(sample({
    components: { buttons: [{ text: 'Copy', backgroundColor: 'oklab(0.999994 0.0000455678 0.0000200868 / 0.05)', color: 'rgb(255, 255, 255)', borderRadius: '4px', padding: '6px 12px' }], inputs: [], links: [], badges: [] },
  }));
  assert.match(md, /backgroundColor: "#FFFFFF0D"/);
  assert.match(md, /background #FFFFFF0D, text #FFFFFF,/);
  assert.deepEqual(errorsIn(md), []);
});

test('a run that measured both themes groups their colours, and the spec tool exports both', () => {
  const themes = {
    light: { background: '#ffffff', foreground: 'lab(0 0 0)', primary: '#1a73e8' },
    dark: { background: '#101010', foreground: '#eeeeee', primary: '#8ab4f8', border: 'rgba(255, 255, 255, 0.1)' },
  };
  const md = generateDesignMd(sample({ themes }));
  assert.deepEqual(errorsIn(md), []);
  assert.match(md, /\n {2}dark:\n {4}surface: "#101010"\n {4}on-surface: "#EEEEEE"\n {4}primary: "#8AB4F8"\n {4}outline: "#FFFFFF1A"\n/);
  assert.match(md, /- \*\*Light theme\*\*: surface #FFFFFF, on-surface #000000, primary #1A73E8\. Tokens under `colors\.light`\./);
  const dir = mkdtempSync(join(tmpdir(), 'design-md-'));
  writeFileSync(join(dir, 'DESIGN.md'), md);
  const css = execFileSync(process.execPath, [SPEC_CLI, 'export', '--format', 'css-vars', join(dir, 'DESIGN.md')], { encoding: 'utf8' });
  rmSync(dir, { recursive: true });
  assert.match(css, /--color-dark-surface: #101010/i);
  assert.doesNotMatch(generateDesignMd(sample({ themes: { light: themes.light } })), /\n {2}(light|dark):/);
});

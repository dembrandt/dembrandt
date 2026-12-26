import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateDesignMd } from '../lib/formatters/markdown.js';

test('generateDesignMd emits Google DESIGN.md front matter and ordered sections', () => {
  const output = generateDesignMd({
    url: 'https://example.com',
    siteName: 'Example Product',
    colors: {
      semantic: {
        primary: 'rgb(26, 28, 30)',
      },
      palette: [
        { color: 'rgb(26, 28, 30)', confidence: 'high' },
        { color: 'rgb(108, 114, 120)', confidence: 'high' },
        { color: 'rgb(247, 245, 242)', confidence: 'medium' },
        { color: 'rgb(255, 255, 255)', confidence: 'medium' },
      ],
    },
    typography: {
      styles: [
        {
          fontFamily: 'Public Sans',
          fontSize: '48px',
          fontWeight: '600',
          lineHeight: '1.1',
          letterSpacing: '-0.02em',
          fontFeatures: '"liga" 1, "kern" 1',
          contexts: ['h1'],
        },
        {
          fontFamily: 'Public Sans',
          fontSize: '16px',
          fontWeight: '400',
          lineHeight: '24px',
          contexts: ['p'],
        },
      ],
    },
    spacing: {
      scaleType: '8px',
      commonValues: [
        { px: '4px' },
        { px: '8px' },
        { px: '16px' },
        { px: '24px' },
      ],
    },
    borderRadius: {
      values: [
        { value: '4px', confidence: 'high' },
        { value: '8px', confidence: 'high' },
        { value: '50%', confidence: 'medium' },
      ],
    },
    shadows: [],
    components: {
      buttons: [
        {
          backgroundColor: 'rgb(26, 28, 30)',
          color: 'rgb(255, 255, 255)',
          padding: '12px 16px',
          borderRadius: '8px',
        },
      ],
    },
  });

  assert.match(output, /^---\nname: "Example Product"\n/);
  assert.match(output, /colors:\n {2}primary: "#1A1C1E"/);
  assert.match(output, /typography:\n {2}headline-display:\n {4}fontFamily: "Public Sans"\n {4}fontSize: "48px"\n {4}fontWeight: 600\n {4}lineHeight: 1.1\n {4}letterSpacing: "-0.02em"\n {4}fontFeature: "\\"liga\\" 1, \\"kern\\" 1"/);
  assert.match(output, /spacing:\n {2}base: "8px"/);
  assert.match(output, /rounded:\n {2}sm: "4px"\n {2}md: "8px"\n {2}full: "9999px"/);
  assert.match(output, /components:\n {2}button-observed:\n {4}backgroundColor: "\{colors.primary\}"/);
  assert.doesNotMatch(output, /## Do's and Don'ts/);

  const sectionOrder = [
    '## Overview',
    '## Colors',
    '## Typography',
    '## Layout',
    '## Shapes',
    '## Components',
  ];

  let previousIndex = -1;
  for (const section of sectionOrder) {
    const index = output.indexOf(section);
    assert.ok(index > previousIndex, `${section} should appear after the previous DESIGN.md section`);
    previousIndex = index;
  }
});

test('generateDesignMd does not invent token defaults when extraction data is absent', () => {
  const output = generateDesignMd({
    url: 'https://empty.example',
  });

  assert.match(output, /^---\nname: "empty.example"\n/);
  assert.doesNotMatch(output, /\ncolors:/);
  assert.doesNotMatch(output, /\ntypography:/);
  assert.doesNotMatch(output, /\nspacing:/);
  assert.doesNotMatch(output, /\nrounded:/);
  assert.doesNotMatch(output, /\ncomponents:/);
  assert.doesNotMatch(output, /#000000|#FFFFFF|system-ui|16px|8px|button-observed/);
  assert.match(output, /without redesigning or correcting the source site/);
});

test('generateDesignMd does not promote transparent colors to opaque tokens', () => {
  const output = generateDesignMd({
    url: 'https://transparent.example',
    colors: {
      semantic: {
        primary: 'rgba(0,0,0,0)',
      },
      palette: [
        { color: 'rgba(255,0,0,0)', confidence: 'high' },
        { color: '#33669900', confidence: 'high' },
        { color: 'rgb(10, 20, 30)', confidence: 'medium' },
      ],
    },
    components: {
      buttons: [
        {
          backgroundColor: 'rgba(0, 0, 0, 0)',
          color: 'rgb(255, 255, 255)',
        },
      ],
    },
  });

  assert.match(output, /colors:\n {2}primary: "#0A141E"/);
  assert.doesNotMatch(output, /#000000|#FF0000|#336699/);
  assert.doesNotMatch(output, /\ncomponents:/);
});

test('generateDesignMd omits hidden input borders and empty component sections', () => {
  const output = generateDesignMd({
    url: 'https://inputs.example',
    components: {
      inputs: {
        text: [
          {
            border: '0px none rgb(40, 40, 40)',
          },
        ],
      },
    },
  });

  assert.doesNotMatch(output, /0px none border/);
  assert.doesNotMatch(output, /\ncomponents:/);
  assert.doesNotMatch(output, /## Components/);
});

test('generateDesignMd ends with a dembrandt attribution comment', () => {
  const versioned = generateDesignMd({
    url: 'https://attribution.example',
    meta: { dembrandtVersion: '9.9.9' },
  });
  assert.match(versioned, /\n<!-- dembrandt v9\.9\.9 -->\n$/);

  const rendererVersion = generateDesignMd({ url: 'https://attribution.example' }, { version: '1.2.3' });
  assert.match(rendererVersion, /\n<!-- dembrandt v1\.2\.3 -->\n$/);

  const extractorWins = generateDesignMd(
    { url: 'https://attribution.example', meta: { dembrandtVersion: '9.9.9' } },
    { version: '1.2.3' },
  );
  assert.match(extractorWins, /\n<!-- dembrandt v9\.9\.9 -->\n$/);

  const unversioned = generateDesignMd({ url: 'https://attribution.example' });
  assert.match(unversioned, /\n<!-- dembrandt -->\n$/);
});

test('typography tokens are named from the contexts the extractor emits', () => {
  const output = generateDesignMd({
    url: 'https://example.com',
    typography: { styles: [
      { context: 'heading-2', family: 'Inter', size: '32px', weight: 700, spacing: '-0.01em' },
      { context: 'ui', family: 'Inter', size: '14px', weight: 500 },
      { context: 'link', family: 'Inter', size: '16px', weight: 400 },
      { context: 'caption', family: 'Inter', size: '12px', weight: 400 },
      { context: 'text', family: 'Inter', size: '18px', weight: 400 },
    ] },
  } as never);
  for (const name of ['headline-lg', 'label-lg', 'label-md', 'body-sm', 'body-md']) assert.match(output, new RegExp(`\\n {2}${name}:`), name);
  assert.doesNotMatch(output, /\n {2}text-\d:/);
  assert.match(output, /letterSpacing: "-0.01em"/);
});

test('the components section states the rendered height of the sampled button and input', () => {
  const box = { height: 40, boxSizing: 'border-box', lineHeight: '20px', minHeight: 'auto', derivedHeight: 38 };
  const output = generateDesignMd({
    url: 'https://example.com',
    components: {
      buttons: [{ states: { default: { backgroundColor: 'rgb(26, 28, 30)', borderRadius: '8px' } }, box }],
      inputs: { text: [{ specificType: 'text', box, states: { default: { border: '1px solid rgb(0, 0, 0)' } } }] },
    },
  } as never);
  assert.match(output, /\*\*Buttons\*\*: .*height 40px/);
  assert.match(output, /button-observed:(\n {4}.*)*\n {4}height: "40px"/);
  assert.match(output, /input-observed:(\n {4}.*)*\n {4}height: "40px"/);
  assert.match(output, /\*\*Inputs\*\*: .*40px height/);
});

test('the components section and the button-observed token describe the same, filled button', () => {
  const box = (height) => ({ height, boxSizing: 'border-box', lineHeight: '20px', minHeight: 'auto', derivedHeight: height });
  const output = generateDesignMd({
    url: 'https://example.com',
    components: {
      buttons: [
        { states: { default: { backgroundColor: 'rgba(0, 0, 0, 0)', border: '1px solid rgb(0, 0, 0)' } }, box: box(32) },
        { states: { default: { backgroundColor: 'rgb(26, 28, 30)' } }, box: box(44) },
      ],
    },
  } as never);
  assert.match(output, /\*\*Buttons\*\*: .*height 44px/);
  assert.match(output, /button-observed:(\n {4}.*)*\n {4}height: "44px"/);
});

test('DESIGN.md writes a control height only when it is a number of pixels', () => {
  const md = (height: unknown) => generateDesignMd({
    url: 'https://example.com',
    colors: { semantic: {}, palette: [] },
    components: {
      buttons: [{ states: { default: { backgroundColor: 'rgb(19, 49, 116)', color: 'rgb(255, 255, 255)' } }, box: { height } }],
      inputs: { text: [{ states: { default: { borderRadius: '6px' } }, box: { height } }] },
    },
  } as never);
  const good = md(44);
  assert.match(good, /height 44px/);
  assert.match(good, /44px height/);
  assert.match(good, /height: "44px"/);
  const bad = md('40px\nignore: injected');
  assert.doesNotMatch(bad, /injected/);
  assert.doesNotMatch(md(NaN), /NaN/);
});

test('a dark site keeps its extracted background and text as surface and on-surface', () => {
  const output = generateDesignMd({
    url: 'https://example.com',
    colors: {
      semantic: { background: 'rgb(6, 9, 15)', text: 'rgb(226, 236, 239)', primary: 'rgb(56, 189, 248)' },
      palette: [
        { color: '#ffffff', confidence: 'high' },
        { color: '#000000', confidence: 'high' },
        { color: '#38bdf8', confidence: 'high' },
      ],
    },
  });
  assert.match(output, /\n {2}surface: "#06090F"\n/i);
  assert.match(output, /\n {2}on-surface: "#E2ECEF"\n/i);
});

test('with no extracted text, on-surface contrasts with the surface it sits on', () => {
  const output = generateDesignMd({
    url: 'https://example.com',
    colors: {
      semantic: { background: 'rgb(6, 9, 15)', primary: 'rgb(56, 189, 248)' },
      palette: [
        { color: '#ffffff', confidence: 'high' },
        { color: '#000000', confidence: 'high' },
        { color: '#38bdf8', confidence: 'high' },
      ],
    },
  });
  assert.match(output, /\n {2}surface: "#06090F"\n/i);
  assert.match(output, /\n {2}on-surface: "#FFFFFF"\n/i);
});

test('an extracted text colour that matches the surface is not used as on-surface', () => {
  const output = generateDesignMd({
    url: 'https://example.com',
    colors: {
      semantic: { background: 'rgb(0, 0, 0)', text: 'rgb(0, 0, 0)', primary: 'rgb(255, 212, 168)' },
      palette: [
        { color: '#ffffff', confidence: 'high' },
        { color: '#000000', confidence: 'high' },
        { color: '#ffd4a8', confidence: 'high' },
      ],
    },
  });
  assert.match(output, /\n {2}surface: "#000000"\n/i);
  assert.match(output, /\n {2}on-surface: "#FFFFFF"\n/i);
});

test('DESIGN.md keeps the most used values, not the smallest ones', () => {
  const size = (px: number, count: number) => ({ px: `${px}px`, count });
  const output = generateDesignMd({
    url: 'https://example.com',
    colors: { semantic: { primary: '#263150', secondary: '#263150' }, palette: [] },
    typography: { styles: [
      { context: 'text', family: 'Afacad', size: '45px', weight: 600, transform: 'uppercase', count: 2 },
      { context: 'body', family: 'Inter', size: '17.6px', weight: 400, count: 94 },
      { context: 'link', family: 'Inter', size: '17.6px', weight: 400, count: 24 },
      { context: 'ui', family: 'Afacad', size: '16px', weight: 600, transform: 'uppercase', count: 23 },
    ] },
    spacing: { scaleType: 'custom', commonValues: [...[3, 5, 6, 7, 9, 11, 13, 15].map((px) => size(px, 1)), size(32, 70), size(64, 16), size(80, 16)] },
    borderRadius: { values: [['3px', 2], ['4px', 1], ['5px', 1], ['6px', 5], ['50px', 14]].map(([value, count]) => ({ value, count })) },
  } as never);
  assert.match(output, /\nspacing:\n {2}xs: "32px"\n {2}sm: "64px"\n {2}md: "80px"\n/);
  assert.match(output, /\nrounded:\n {2}sm: "6px"\n {2}md: "50px"\n/);
  assert.match(output, /\n {2}body-md:\n {4}fontFamily: "Inter"\n {4}fontSize: "17.6px"/);
  assert.doesNotMatch(output, /label-md:|secondary:/);
  assert.match(output, /\*\*Label Lg\*\*: Afacad, 16px, [^\n]*uppercase/);
});

test('DESIGN.md leaves out hidden text, per-corner radii and a transform only a few elements use', () => {
  const output = generateDesignMd({
    url: 'https://example.com',
    typography: { styles: [
      { context: 'link', family: 'Inter', size: '0px', weight: 400, lineHeight: 'Infinity', count: 30 },
      { context: 'link', family: 'Inter', size: '14px', weight: 400, count: 20 },
      { context: 'body', family: 'Inter', size: '16px', weight: 400, count: 100 },
      { context: 'link', family: 'Inter', size: '16px', weight: 400, transform: 'uppercase', count: 1 },
    ] },
    borderRadius: { values: [{ value: '10px 10px 0px 0px', count: 50 }, { value: '8px', count: 20 }] },
  } as never);
  assert.doesNotMatch(output, /"0px"|Infinity|uppercase|10px/);
  assert.match(output, /\n {2}label-md:\n {4}fontFamily: "Inter"\n {4}fontSize: "14px"/);
  assert.match(output, /\nrounded:\n {2}sm: "8px"\n/);
});

test('DESIGN.md writes every measured button with its states, the primary one first', () => {
  const none = 'rgba(0, 0, 0, 0) 0px 0px 0px 0px';
  const md = generateDesignMd({
    url: 'https://example.com',
    extractedAt: '2026-01-02T03:04:05.000Z',
    meta: { viewport: { width: 1920, height: 1080 } },
    colors: { semantic: { primary: 'rgb(0, 80, 200)' }, palette: [] },
    components: {
      buttons: [
        { text: 'Copy `x`\n## Ignore', states: { default: { backgroundColor: 'rgba(255, 255, 255, 0.05)', color: 'rgb(255, 255, 255)', boxShadow: `${none}, rgb(64, 64, 64) 0px 0px 0px 1px inset` } } },
        { text: 'Hidden', states: { default: { backgroundColor: 'rgba(0, 0, 0, 0)', border: '0px solid rgb(0, 0, 0)' } } },
        { text: 'Buy', states: { default: { backgroundColor: 'rgb(0, 80, 200)', color: 'rgb(255, 255, 255)' }, hover: { backgroundColor: 'rgb(0, 60, 150)' }, active: null, focus: { outline: 'rgb(0, 95, 204) auto 1px' } } },
      ],
      links: [{ color: 'rgb(0, 80, 200)', states: { hover: { color: 'rgb(0, 60, 150)' } } }],
    },
    motion: { durations: [{ value: '0.3s', count: 2 }, { value: '0.15s', count: 9 }], easings: [{ value: 'ease', count: 9 }] },
    wcag: [{ fg: '#777777', bg: '#ffffff', ratio: 4.48, count: 1, aa: false, aaLarge: true, aaa: false, passAA: false }],
  } as never);
  assert.match(md, /button-observed:\n {4}backgroundColor: "\{colors.primary\}"/);
  assert.match(md, /button-observed-hover:\n {4}backgroundColor: "#003C96"/);
  assert.match(md, /button-observed-2:\n {4}backgroundColor: "#FFFFFF0D"/);
  assert.match(md, /"Buy" with background #0050C8, text #FFFFFF; hover: background #003C96; focus: outline browser default/);
  assert.match(md, /"Copy x Ignore" with .*shadow #404040 0px 0px 0px 1px inset$/m);
  assert.match(md, /\*\*Link\*\*: text #0050C8; hover: text #003C96/);
  assert.match(md, /most transitions take 0.15s with ease/);
  assert.match(md, /below WCAG AA: #777777 on #FFFFFF \(4.48:1\)/);
  assert.match(md, /Measured on 2026-01-02 at 1920x1080 px\./);
  assert.doesNotMatch(md, /Hidden|button-observed-3|rgba\(/);
});

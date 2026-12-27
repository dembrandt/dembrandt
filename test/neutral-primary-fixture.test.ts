import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { extractColors } from '../lib/extractors/colors.js';
import { settlePrimary } from '../lib/extractors/primary.js';

// The rescue only fires when semantic.primary lands on a near-neutral. Two
// corpus sites sat just above the old 0.12 gate with their real brand colour
// already in the palette, so the gate, not the candidate bar, was the blocker.

const GREY = '#374151';
const BRAND = '#ff5416';

function doc(body: string, rootVars = ''): string {
  return `<!doctype html><html><head><style>:root{${rootVars}}` +
    `*{margin:0;padding:0;box-sizing:border-box}</style></head>` +
    `<body style="background:#ffffff">${body}</body></html>`;
}

/** A grey element whose class says "primary", which is how the neutral wins the slot. */
function neutralPrimary(): string {
  return `<div class="primary-surface" style="background:${GREY};width:1200px;height:500px">` +
    `<p style="color:#ffffff">Surface</p></div>`;
}

function ctas(color: string, n = 6): string {
  return Array.from({ length: n }, (_, i) =>
    `<button class="btn btn-cta" style="background:${color};color:#fff;width:${160 + i}px;height:48px">Go</button>`,
  ).join('');
}

let browser: Browser | null = null;
let page: Page | null = null;

before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
});

after(async () => {
  await browser?.close();
});

async function primaryOf(html: string): Promise<string> {
  await page!.setContent(html);
  const result = await extractColors(page!);
  settlePrimary(result as never);
  return String(result.semantic?.primary ?? '').toLowerCase();
}

test('a near-neutral primary is replaced by the recurring CTA colour', async () => {
  const primary = await primaryOf(doc(neutralPrimary() + ctas(BRAND)));
  assert.ok(primary.includes('255, 84, 22') || primary.includes(BRAND),
    `expected the brand orange to take the slot, got ${primary}`);
});

test('a declared brand token also rescues the slot', async () => {
  const primary = await primaryOf(
    doc(neutralPrimary() + ctas(BRAND, 1), `--brand-primary: ${BRAND};`),
  );
  assert.ok(primary.includes('255, 84, 22') || primary.includes(BRAND),
    `expected the declared token to take the slot, got ${primary}`);
});

test('a chromatic primary is left alone: the rescue never fires above the gate', async () => {
  const chromaticPrimary =
    `<div class="primary-surface" style="background:${BRAND};width:1200px;height:500px">x</div>`;
  const primary = await primaryOf(doc(chromaticPrimary + ctas('#16a34a')));
  assert.ok(primary.includes('255, 84, 22') || primary.includes(BRAND),
    `a brand-coloured primary must survive, got ${primary}`);
});

test('an accent with no token or CTA backing does not displace a neutral primary', async () => {
  const decoration = Array.from({ length: 4 }, () =>
    `<span style="background:#a855f7;display:inline-block;width:20px;height:20px"></span>`).join('');
  const primary = await primaryOf(doc(neutralPrimary() + decoration));
  assert.ok(!primary.includes('168, 85, 247'),
    `a merely chromatic accent is not a brand signal, got ${primary}`);
});

const dots = (color: string, n: number, size = 8) => Array.from({ length: n }, () =>
  `<span style="background:${color};display:inline-block;width:${size}px;height:${size}px"></span>`).join('');

for (const [what, count, size, expected] of [
  ['a crowd of decorative dots does not outvote the brand colour', 60, 8, '255, 84, 22'],
  ['a few dots are counted one by one', 18, 8, '118, 18, 250'],
  ['larger boxes are counted one by one', 60, 20, '118, 18, 250'],
] as const) {
  test(what, async () => {
    const accents = `<p style="color:${BRAND}">Brand</p>`.repeat(12);
    const primary = await primaryOf(doc(neutralPrimary() + accents + dots('#7612fa', count, size), `--accent: ${BRAND}; --dot-fill: #7612fa;`));
    assert.ok(primary.includes(expected), `expected ${expected}, got ${primary}`);
  });
}

test('a brand colour used only on many bullets stays the primary, with its real count', async () => {
  await page!.setContent(doc(`<h1>Features</h1>` + dots(BRAND, 24, 6)));
  const { semantic, palette } = await extractColors(page!);
  assert.equal(semantic.primary, 'rgb(255, 84, 22)');
  assert.equal(palette.find((c: { normalized: string }) => c.normalized === BRAND).count, 24);
});

test('dots with "primary" in their class keep the primary', async () => {
  const primary = await primaryOf(doc(`<button class="bg-primary" style="background:${BRAND}">Buy</button>` +
    dots(BRAND, 24).replaceAll('<span ', '<span class="bg-primary" ') + '<div style="background:#0a9d58;height:200px">Card</div>'.repeat(5)));
  assert.ok(primary.includes('255, 84, 22'), `got ${primary}`);
});

const entry = (normalized: string, count: number, more = {}) => ({ color: normalized, normalized, count, confidence: 'high', sources: [], ...more });
function settled(rule: string, primary: string, rest: { text?: string; background?: string }, palette: object[], tokens: string[] = [], buttons: object[] = []) {
  const colors = { semantic: { background: '#ffffff', ...rest, primary }, palette: [entry(primary, 40), ...palette], semanticEvidence: { primary: { decision: 'elected', rule, reason: '', tokens, alternates: [] } } };
  settlePrimary(colors as never, buttons.map((look) => ({ states: { default: look } })));
  return `${colors.semantic.primary} ${colors.semanticEvidence.primary.rule}`;
}
const BLUE = entry('#0072ce', 21, { tokens: ['--pacific'] });
const MARK = entry('#42b883', 2, { tokens: ['--green'], sources: ['logo'] });

for (const [what, got, expected] of [
  ['the near-black copy gives way to a declared colour in use', () => settled('token', '#101820', { text: '#101820' }, [BLUE], ['--black']), '#0072ce not-text'],
  ['navy copy gives way to a declared colour of the logo', () => settled('neutral-rescue-token', '#213547', { text: '#213547' }, [MARK]), '#42b883 not-text'],
  ['navy copy stays without a logo colour', () => settled('token', '#133174', { text: '#133174' }, [BLUE]), '#133174 token'],
  ['a brand that is dark by name stays', () => settled('token', '#101820', { text: '#101820' }, [BLUE], ['--brand-primary']), '#101820 token'],
  ['a dark brand with a dark button stays', () => settled('token', '#101820', { text: '#101820' }, [BLUE], [], [{ backgroundColor: 'rgb(16, 24, 32)' }]), '#101820 token'],
  ['a colour seen once is no replacement', () => settled('token', '#101820', { text: '#101820' }, [{ ...BLUE, count: 1 }]), '#101820 token'],
  ['a sale colour is no replacement', () => settled('token', '#101820', { text: '#101820' }, [entry('#d92d20', 9, { tokens: ['--sale'] })]), '#101820 token'],
  ['the page background gives way to the logo', () => settled('class', '#16171d', { text: '#ffffff', background: '#16171d' }, [entry('#863bff', 10, { sources: ['logo'] })]), '#863bff not-background'],
  ['a pale button gives way to a declared colour', () => settled('cta', '#e0e5f5', { text: '#00002e' }, [BLUE]), '#0072ce not-quiet-button'],
  ['a button colour is kept', () => settled('cta', '#a72145', { text: '#101820' }, [MARK]), '#a72145 cta'],
  ['a dark brand with an outlined button stays', () => settled('token', '#101820', { text: '#101820' }, [BLUE], [], [{ border: '1px solid rgb(16, 24, 32)' }]), '#101820 token'],
  ['an outlined button beside a filled one in colour is the secondary one', () => settled('token', '#101820', { text: '#101820' }, [BLUE], [], [{ backgroundColor: 'rgb(0, 114, 206)', border: '0px solid rgb(16, 24, 32)' }, { border: '1px solid rgb(16, 24, 32)' }]), '#0072ce not-text'],
  ['a border without width is no outline', () => settled('token', '#101820', { text: '#101820' }, [BLUE], [], [{ border: '0px none rgb(16, 24, 32)' }]), '#0072ce not-text'],
  ['a dark brand with a dark button in oklch stays', () => settled('token', '#101828', { text: '#101828' }, [BLUE], [], [{ backgroundColor: 'oklch(0.21 0.034 264.665)' }]), '#101828 token'],
  ['a dark brand with an outline in oklch stays', () => settled('token', '#101828', { text: '#101828' }, [BLUE], [], [{ border: '1px solid oklch(0.21 0.034 264.665)' }]), '#101828 token'],
  ['a see-through button in oklch is no brand', () => settled('token', '#101828', { text: '#101828' }, [BLUE], [], [{ backgroundColor: 'oklch(0.21 0.034 264.665 / 0.05)' }]), '#0072ce not-text'],
  ['a see-through grey button is no brand', () => settled('token', '#101820', { text: '#101820' }, [BLUE], [], [{ backgroundColor: 'rgba(16, 24, 32, 0.05)' }]), '#0072ce not-text'],
  ['a token named primary in camel case is the brand', () => settled('token', '#101820', { text: '#101820' }, [BLUE], ['--colorPrimary']), '#101820 token'],
  ['a token for primary text is no brand', () => settled('token', '#101820', { text: '#101820' }, [BLUE], ['--text-primary']), '#0072ce not-text'],
  ['a token used twice is no replacement', () => settled('token', '#101820', { text: '#101820' }, [entry('#ef4444', 2, { tokens: ['--color-red-500'] })]), '#101820 token'],
  ['a colour name that only starts like a status is a colour', () => settled('token', '#101820', { text: '#101820' }, [entry('#7fff00', 9, { tokens: ['--chartreuse'] })]), '#7fff00 not-text'],
  ['a class name with logo in it is not the logo', () => settled('token', '#133174', { text: '#133174' }, [entry('#e11d48', 9, { sources: ['dialogOpen', 'logout-box'] })]), '#133174 token'],
  ['a colour that is not the copy stays, whatever the logo has', () => settled('token', '#0c66e4', { text: '#101820' }, [MARK]), '#0c66e4 token'],
  ['a pale button beside a black one gives way to nothing', () => settled('cta', '#eeeeee', { text: '#111111' }, [BLUE], [], [{ backgroundColor: 'rgb(17, 17, 17)' }]), '#eeeeee cta'],
] as const) test(what, () => assert.equal(got(), expected));

test('the evidence and the accent follow the primary', () => {
  const colors = { semantic: { primary: '#101820', text: '#101820', background: '#ffffff', accent: '#7dd3fc' }, palette: [entry('#101820', 40), entry('#0284c7', 20, { tokens: ['--sky'] })], semanticEvidence: { primary: { decision: 'elected', rule: 'token', reason: '', tokens: [], alternates: [{ color: '#0284c7', count: 20, sources: [] }] } } };
  settlePrimary(colors as never);
  assert.equal(colors.semantic.accent, undefined);
  assert.deepEqual(colors.semanticEvidence.primary.alternates.map(({ color }) => color), ['#101820']);
});

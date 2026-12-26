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

const entry = (normalized: string, count: number, more = {}) => ({ color: normalized, normalized, count, confidence: 'high', sources: [], ...more });
function settled(rule: string, primary: string, rest: { text?: string; background?: string }, palette: object[], tokens: string[] = [], buttons: string[] = []) {
  const colors = { semantic: { background: '#ffffff', ...rest, primary }, palette: [entry(primary, 40), ...palette], semanticEvidence: { primary: { decision: 'elected', rule, reason: '', tokens, alternates: [] } } };
  settlePrimary(colors as never, buttons.map((backgroundColor) => ({ states: { default: { backgroundColor } } })));
  return `${colors.semantic.primary} ${colors.semanticEvidence.primary.rule}`;
}
const BLUE = entry('#0072ce', 21, { tokens: ['--pacific'] });
const MARK = entry('#42b883', 2, { tokens: ['--green'], sources: ['logo'] });

for (const [what, got, expected] of [
  ['the near-black copy gives way to a declared colour in use', () => settled('token', '#101820', { text: '#101820' }, [BLUE], ['--black']), '#0072ce not-text'],
  ['navy copy gives way to a declared colour of the logo', () => settled('neutral-rescue-token', '#213547', { text: '#213547' }, [MARK]), '#42b883 not-text'],
  ['navy copy stays without a logo colour', () => settled('token', '#133174', { text: '#133174' }, [BLUE]), '#133174 token'],
  ['a brand that is dark by name stays', () => settled('token', '#101820', { text: '#101820' }, [BLUE], ['--brand-primary']), '#101820 token'],
  ['a dark brand with a dark button stays', () => settled('token', '#101820', { text: '#101820' }, [BLUE], [], ['rgb(16, 24, 32)']), '#101820 token'],
  ['a colour seen once is no replacement', () => settled('token', '#101820', { text: '#101820' }, [{ ...BLUE, count: 1 }]), '#101820 token'],
  ['a sale colour is no replacement', () => settled('token', '#101820', { text: '#101820' }, [entry('#d92d20', 9, { tokens: ['--sale'] })]), '#101820 token'],
  ['the page background gives way to the logo', () => settled('class', '#16171d', { text: '#ffffff', background: '#16171d' }, [entry('#863bff', 10, { sources: ['logo'] })]), '#863bff not-background'],
  ['a pale button gives way to a declared colour', () => settled('cta', '#e0e5f5', { text: '#00002e' }, [BLUE]), '#0072ce not-quiet-button'],
  ['a button colour is kept', () => settled('cta', '#a72145', { text: '#101820' }, [MARK]), '#a72145 cta'],
] as const) test(what, () => assert.equal(got(), expected));

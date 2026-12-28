import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, before, after } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { extractColors } from '../lib/extractors/colors.js';
import { extractButtonStyles } from '../lib/extractors/components.js';
import { extractBranding } from '../lib/extractors/index.js';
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
interface Look { backgroundImage?: string; text?: string; disabled?: boolean; aboveFold?: boolean; backgroundColor?: string; border?: string }
function settled(rule: string, primary: string, rest: { text?: string; background?: string }, palette: object[], tokens: string[] = [], buttons: Look[] = [], first = {}) {
  const colors = { semantic: { background: '#ffffff', ...rest, primary }, palette: [entry(primary, 40, { tokens, ...first }), ...palette], semanticEvidence: { primary: { decision: 'elected', rule, reason: '', tokens, alternates: [] } } };
  settlePrimary(colors as never, buttons.map(({ text, disabled, aboveFold, ...look }) => ({ text, disabled, aboveFold, states: { default: look } })));
  return `${colors.semantic.primary} ${colors.semanticEvidence.primary.rule}`;
}
const BLACK = { backgroundColor: '#111111' };
const loose = (primary: string, buttons: Look[], tokens = ['--accent'], first = {}, background = '#ffffff') => settled('neutral-rescue-token', primary, { background }, [], tokens, buttons, first);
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
  ...([['#010101', '1, 1, 1'], ['#111222', '17, 18, 34'], ['#fefefe', '254, 254, 254'], ['#fffffc', '255, 255, 252']] as const).map(([fill, rgb]) => [`a main button in ${fill} keeps its exact colour`,
    () => loose('#828fff', [{ backgroundColor: fill }], ['--link-hover'], {}, /^#[01]/.test(fill) ? '#ffffff' : '#101010'), `rgb(${rgb}) main-button`] as const),
  ['a colour of the logo stays beside a white button', () => loose('#ff6363', [{ backgroundColor: '#e6e6e6' }], ['--red'], { sources: ['logo'] }, '#07080a'), '#ff6363 neutral-rescue-token'],
  ['a colour named as the brand stays beside a black button', () => loose('#ff5a00', [BLACK], ['--color-primary', '--link-hover']), '#ff5a00 neutral-rescue-token'],
  ['a name for a link or a light shade is not the brand', () => loose('#b6caff', [BLACK], ['--link-primary', '--colors-primaryLight']), 'rgb(17, 17, 17) main-button'],
  ['a colour on a button stays', () => loose('#8b3dff', [BLACK, { backgroundColor: '#8b3dff' }]), '#8b3dff neutral-rescue-token'],
  ['a quiet button before the main one is passed', () => loose('#828fff', [{ backgroundColor: '#eeeeee', text: 'Log in' }, BLACK]), 'rgb(17, 17, 17) main-button'],
  ['a button in colour stands out from a black one', () => loose('#b6caff', [BLACK, { backgroundColor: '#0131ff' }]), 'rgb(1, 49, 255) main-button'],
  ['notices, skip links, other logins and disabled buttons are not the main one', () => loose('#828fff', [{ backgroundColor: '#000000', text: 'Accept all' }, { backgroundColor: '#000000', text: 'Skip to content' }, { backgroundColor: '#1877f2', text: 'Continue with Facebook' }, { ...BLACK, disabled: true }]), '#828fff neutral-rescue-token'],
  ['a button of the hero wins over a brighter one below', () => loose('#828fff', [{ backgroundColor: '#ff0000' }, { ...BLACK, aboveFold: true }]), 'rgb(17, 17, 17) main-button'],
  ['a quiet button of the hero leaves the choice to the rest of the page', () => loose('#828fff', [BLACK, { backgroundColor: '#eeeeee', aboveFold: true }]), 'rgb(17, 17, 17) main-button'],
  ['a softer button in colour goes before a black one beside it', () => loose('#ff5a00', [{ ...BLACK, text: 'Log in', aboveFold: true }, { backgroundColor: '#635bff', aboveFold: true }]), 'rgb(99, 91, 255) main-button'],
  ['a button in colour below the fold does not beat a black one in the hero', () => loose('#ff5a00', [{ ...BLACK, aboveFold: true }, { backgroundColor: '#635bff' }]), 'rgb(17, 17, 17) main-button'],
  ['a colour in the gradient of a button stays', () => loose('#ff5a00', [BLACK, { backgroundImage: 'linear-gradient(90deg, rgb(255, 90, 0), rgb(255, 138, 0))' }]), '#ff5a00 neutral-rescue-token'],
  ['a main button with a gradient names no colour', () => loose('#828fff', [BLACK, { backgroundColor: '#000000', backgroundImage: 'linear-gradient(90deg, rgb(255, 0, 90), rgb(255, 138, 0))' }]), '#828fff neutral-rescue-token'],
  ['a faint shine on a button leaves its fill', () => loose('#828fff', [{ ...BLACK, backgroundImage: 'linear-gradient(rgba(255, 255, 255, 0.2), rgba(255, 255, 255, 0))' }]), 'rgb(17, 17, 17) main-button'],
  ['a colour that outlines a button stays', () => loose('#ff5a00', [BLACK, { border: '2px solid rgb(255, 90, 0)' }]), '#ff5a00 neutral-rescue-token'],
  ['a see-through button is not the main one', () => loose('#828fff', [{ backgroundColor: 'rgba(17, 17, 17, 0.5)' }]), '#828fff neutral-rescue-token'],
  ['the brand in a dark theme is the brand', () => loose('#ff5a00', [BLACK], ['--theme-dark-primary']), '#ff5a00 neutral-rescue-token'],
  ...['#5e6ad2', '#7c5cbf', '#5b7fa6', '#0b6b3a'].map((fill) => [`a muted ${fill} button goes before a black one beside it`, () => loose('#ff5a00', [{ backgroundColor: '#000000', text: 'Log in', aboveFold: true }, { backgroundColor: fill, aboveFold: true }]).startsWith('rgb(0, 0, 0)'), false] as const),
  ['a pastel label does not beat a black button', () => loose('#828fff', [{ ...BLACK, aboveFold: true }, { backgroundColor: '#fde68a', aboveFold: true, text: 'Try it' }]), 'rgb(17, 17, 17) main-button'],
  ['a gradient of one colour is a plain fill', () => loose('#828fff', [{ backgroundImage: 'linear-gradient(rgb(17, 17, 17), rgb(17, 17, 17))' }]), '#111111 main-button'],
  ['the ink gives way beside an outlined button of its own', () => settled('cta', '#091e42', { text: '#091e42' }, [], [], [{ backgroundColor: '#0065ff' }, { backgroundColor: '#0065ff' }, { border: '1px solid rgb(9, 30, 66)' }]), 'rgb(0, 101, 255) main-button'],
  ['the ink stays beside several grey buttons', () => settled('cta', '#091e42', { text: '#091e42' }, [], [], [{ backgroundColor: '#707070' }, { backgroundColor: '#707070' }]), '#091e42 cta'],
  ...['Alle akzeptieren', 'Tout accepter', 'Hyväksy kaikki', 'Got it', 'Deny', 'Accept all cookies', 'Accept & continue', 'Agree and proceed', 'Accept all and visit site', 'Accept only required cookies', 'I agree to the terms', 'Accept all.', 'Reject non-essential', 'Got it!', 'Alle Cookies akzeptieren', 'Accepter tous les cookies', 'Zum Inhalt springen', 'Siirry sisältöön', 'Ir al contenido', 'Mit Google anmelden', 'WhatsApp'].map((text) => [`"${text}" is not the main button`, () => loose('#828fff', [{ ...BLACK, text }]), '#828fff neutral-rescue-token'] as const),
  ...['Accept payments', 'Install for GitHub', 'Get started', 'Aloita', 'Continue', 'Siirry kassalle', 'Ir a la tienda', 'Gå till butiken', 'Accept the offer', 'Design for Apple', 'Read the blog on GitHub'].map((text) => [`"${text}" can be the main button`, () => loose('#828fff', [{ ...BLACK, text }]), 'rgb(17, 17, 17) main-button'] as const),
  ['a quiet button alone replaces nothing', () => loose('#828fff', [{ backgroundColor: '#e5e5e5' }]), '#828fff neutral-rescue-token'],
  ['light words on a ground read as white mean a dark page', () => settled('neutral-rescue-token', '#828fff', { text: '#f7f8f8' }, [], [], [{ backgroundColor: 'lch(18.634 1.075 272)' }, { backgroundColor: 'oklch(0.92 0.002 286)' }]).replace(/\d+/g, (n) => (Number(n) > 200 ? 'x' : n)), 'rgb(x, x, x) main-button'],
  ['the ink gives way to a colour that fills several buttons', () => settled('cta', '#091e42', { text: '#091e42' }, [], [], [{ backgroundColor: '#0065ff' }, { backgroundColor: '#0065ff' }]), 'rgb(0, 101, 255) main-button'],
  ['the copy gives way to the logo before the main button', () => settled('neutral-rescue-token', '#101820', { text: '#101820' }, [MARK], [], [{ backgroundColor: '#f77255' }]), '#42b883 not-text'],
  ['the ink the manifest names stays', () => settled('cta', '#0d2530', { text: '#0d2530' }, [], [], [{ backgroundColor: '#ff8a00' }, { backgroundColor: '#ff8a00' }], { sources: ['manifest:theme_color'] }), '#0d2530 cta'],
  ['the ink stays beside a single button in colour', () => settled('cta', '#091e42', { text: '#091e42' }, [], [], [{ backgroundColor: '#ffe500' }]), '#091e42 cta'],
  ['a colour of the menu gives way to a button in colour in the hero', () => settled('class', '#082a4d', {}, [], [], [{ backgroundColor: '#0077b3', aboveFold: true }]), 'rgb(0, 119, 179) main-button'],
  ['a button in colour below the fold leaves a colour of the menu', () => settled('class', '#082a4d', {}, [], [], [{ backgroundColor: '#0077b3' }]), '#082a4d class'],
  ['a black button in the hero leaves a colour of the menu', () => settled('class', '#e20074', {}, [], [], [{ ...BLACK, aboveFold: true }]), '#e20074 class'],
  ['a colour of the logo stays beside another button in the hero', () => settled('cta', '#052962', {}, [], [], [{ backgroundColor: '#ffe500', aboveFold: true }], { sources: ['logo'] }), '#052962 cta'],
  ['a colour named as the brand stays beside another button in the hero', () => settled('token', '#052962', {}, [], ['--brand'], [{ backgroundColor: '#0077b3', aboveFold: true }]), '#052962 token'],
  ['a colour that fills a button itself stays', () => settled('class', '#24578f', {}, [], [], [{ backgroundColor: '#cc0000', aboveFold: true }, { backgroundColor: '#24578f' }]), '#24578f class'],
] as const) test(what, () => assert.equal(got(), expected));

test('a button look is above the fold when any button with it is', async () => {
  const button = (color: string) => `<button style="background:${color};color:#fff;width:160px;height:48px;border:0">Go</button>`;
  await page!.setContent(doc(`${button('#111111')}<div style="height:3000px"></div>${button('#ff0000')}${button('#111111')}`));
  const buttons: { aboveFold?: boolean; states: { default: { backgroundColor: string } } }[] = await extractButtonStyles(page!);
  assert.deepEqual(buttons.map((b) => [b.states.default.backgroundColor, b.aboveFold]), [['rgb(17, 17, 17)', true], ['rgb(255, 0, 0)', undefined]]);
});

test('a skip link outside the screen is not above the fold, and a look is named by a button of the page', async () => {
  const button = (text: string, style = '') => `<button style="background:#111111;color:#fff;width:160px;height:48px;border:0;${style}">${text}</button>`;
  await page!.setContent(doc(button('Weiter', 'position:absolute;top:-60px;background:#000') + button('Menu', 'position:absolute;left:-400px;background:#333') + button('Accept all') + button('Start free') + button('OK', 'background:#555')));
  const buttons: { text: string; aboveFold?: boolean }[] = await extractButtonStyles(page!);
  assert.deepEqual(buttons.map((b) => [b.text, b.aboveFold]).sort(), [['Menu', undefined], ['OK', undefined], ['Start free', true], ['Weiter', undefined]]);
});

test('the dark theme keeps a colour of the logo as the primary', async () => {
  const site = http.createServer((request, response) => response.setHeader('content-type', 'text/html').end(request.url === '/' ? `<!doctype html><html lang="en"><head><title>Acme</title><style>
    :root{--accent:#ff5a00}*{margin:0}body{background:#fff;color:#111}button{padding:12px 24px;border:0;font-size:16px;background:#111;color:#fff}
    @media (prefers-color-scheme:dark){body{background:#101010;color:#eee}button{background:#fff;color:#111}}</style></head><body><header><a href="/" class="logo" aria-label="Acme"><svg width="120" height="32"><path fill="#ff5a00" d="M0 0h120v32H0z"/></svg></a><button>Start free</button></header>
    ${neutralPrimary()}${'<p style="color:var(--accent)">Accent words that are here to fill the page</p>'.repeat(12)}</body></html>` : ''));
  await new Promise<void>((done) => { site.listen(0, '127.0.0.1', done); });
  const own = await chromium.launch();
  try {
    const { colors } = await extractBranding(`http://127.0.0.1:${(site.address() as AddressInfo).port}/`, { start() {}, stop() {}, warn() {}, text: '' } as never, own, { darkMode: true } as never);
    assert.equal(colors.semantic.primary, 'rgb(255, 90, 0)');
  } finally { await own.close(); site.close(); }
});

test('the evidence and the accent follow the primary', () => {
  const colors = { semantic: { primary: '#101820', text: '#101820', background: '#ffffff', accent: '#7dd3fc' }, palette: [entry('#101820', 40), entry('#0284c7', 20, { tokens: ['--sky'] })], semanticEvidence: { primary: { decision: 'elected', rule: 'token', reason: '', tokens: [], alternates: [{ color: '#0284c7', count: 20, sources: [] }] } } };
  settlePrimary(colors as never);
  assert.equal(colors.semantic.accent, undefined);
  assert.deepEqual(colors.semanticEvidence.primary.alternates.map(({ color }) => color), ['#101820']);
});

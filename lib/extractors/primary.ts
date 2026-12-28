import { normalizeCssColor } from '../color-parse.js';
import { convertColor, deltaE } from '../colors.js';
import { markVariants } from './colors.js';
import type { Colors, PaletteColor } from '../types.js';

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export const spread = (hex: string) => { const c = channels(hex); return (Math.max(...c) - Math.min(...c)) / 255; };
const lightness = (hex: string) => parseFloat(/[\d.]+/.exec(convertColor(hex)?.lch ?? '')?.[0] ?? '0');
const hexOf = (value: unknown): string | null => (typeof value === 'string' && convertColor(value)?.hex.toLowerCase()) || null;

const inMark = (entry: PaletteColor) => (entry.sources ?? []).some((source) => source === 'logo' || source === 'manifest:theme_color');
const declared = (entry: PaletteColor) => Boolean(entry.tokens?.length);
const wordsOf = (name: string) => name.replace(/([a-z\d])([A-Z])/g, '$1-$2').toLowerCase().split(/[^a-z\d]+/);
const named = (name: string, meaning: RegExp) => wordsOf(name).some((word) => meaning.test(word));
const STATUS = /^(errors?|danger|destructive|invalid|required|warn|warning|success|info|sale|alert|status|chart|critical|positive|negative)$/;
const STATE = /^(hover|active|pressed|focus|link)$/;
const SHADE = /^(light|lighter|dark|darker|secondary|tertiary)$/;
export const isBrandName = (name: string) => named(name, /^(brand|primary)$/) && !named(name, /^(text|fg|foreground|on|ink|copy|content|font|body)$/);
/** `--primary-light` is a shade of the brand; `--dark-primary` is the brand in a dark theme. */
const isBrandItself = (name: string) => isBrandName(name) && !named(name, STATE)
  && !wordsOf(name).some((word, i, words) => SHADE.test(word) && words.slice(0, i).some((before) => /^(brand|primary)$/.test(before)));
/** The colour in a fill or a border, in any notation. Null when it is mostly see-through. */
const solid = (value = '') => {
  const color = normalizeCssColor(/[a-z-]+\([^)]*\)|#[0-9a-f]{3,8}/i.exec(value)?.[0] ?? '');
  return color && color.alpha >= 0.5 ? color.hex.toLowerCase() : null;
};

const REASONS = {
  'not-background': 'the first pick is the page background, replaced by a declared or logo colour',
  'not-quiet-button': 'the first pick is a pale button fill, replaced by a declared or logo colour',
  'main-button': 'the first pick is on no button, not in the logo and not named as the brand, replaced by the fill of the main button',
  'not-text': 'the first pick is the colour of the text, replaced by a declared or logo colour',
};

interface Button { text?: string; disabled?: boolean; aboveFold?: boolean; states?: { default?: { backgroundColor?: string; border?: string; backgroundImage?: string } } }

const CONSENT = 'accept|agree|allow|reject|decline|deny|got it|understand|akzeptieren|zustimmen|zulassen|ablehnen|accepteren|weigeren|accepter|refuser|aceptar|rechazar|aceitar|rejeitar|accetta|rifiuta|hyväksy|hylkää|salli|godkänn|acceptera|avvisa|godta';
const CONSENT_REST = 'i|to|the|our|all|only|and|&|cookies?|necessary|non-essential|essential|selected|optional|required|terms|close|continue|proceed|visit|site|alles?|tout|tous|les|todas?|todos?|las|los|tudo|os|tutt[io]|kaikki|vain|evästeet|välttämättömät|alla';
/** Skip links, answers to a notice, logins with another service, chats and labels. */
export const NOT_MAIN = new RegExp([
  '^(skip|jump) (to|past|over|navigation|main)( |$)', '^(direkt )?(zum|zur) \\S*(inhalt|navigation)', ' (au contenu|al contenido|al contenuto|para o conteúdo)', '^(siirry|hyppää) \\S*(sisältöön|navigaatioon)', '^(hoppa|gå|spring) til\\S* \\S*(innehåll|indhold|innhold)',
  `^(?=(.* )?(${CONSENT})([ !.]|$))(${CONSENT}|${CONSENT_REST})( (${CONSENT}|${CONSENT_REST}))*[!.]?$`, '^ok(ay)?!?$',
  '^(?=(.* )?(continue|sign|log|login|register|weiter|anmelden|jatka|kirjaudu|fortsätt|continuer|connecter|continuar|iniciar|accedi)( |$)).* (google|facebook|apple|github|microsoft|linkedin)( |$)',
  '^(whatsapp|messenger|telegram|sale|new|beta)$',
].join('|'), 'i');

/** The colours of a gradient that hides the fill under it. */
const gradientOf = (image = '') => (image.replace(/url\([^)]*\)/gi, '').match(/(?:rgba?|hsla?|oklch|oklab|lch|lab|color)\([^()]*\)|#[0-9a-f]{3,8}/gi) ?? [])
  .map((stop) => normalizeCssColor(stop)).filter((stop) => stop && stop.alpha >= 0.7).map((stop) => stop!.hex.toLowerCase());

/**
 * The filled button that stands out most in the header or the hero, or else on the page. Colour stands out more than
 * black or white, but a pastel does not. Null when that button is a gradient, which has no single colour. Black, white and pale colours are told apart by use:
 * on this button they are the brand's, as ground or ink they are not.
 */
function mainButton(buttons: Button[], ground: string | null, text: string | null) {
  const light = (hex: string | null, otherwise: number) => (hex ? lightness(hex) : otherwise);
  // Light words on a light ground mean that the ground was read wrongly.
  const page = text && Math.abs(light(text, 0) - light(ground, 100)) < 30 ? (light(text, 0) > 50 ? 0 : 100) : light(ground, 100);
  let best: { color: string; normalized: string; weight: number; gradient: boolean; aboveFold: boolean } | null = null;
  for (const { text: label = '', disabled, aboveFold, states } of buttons) {
    if (disabled || NOT_MAIN.test(label.trim())) continue;
    const stops = gradientOf(states?.default?.backgroundImage), plain = normalizeCssColor(states?.default?.backgroundColor ?? '');
    const candidates = stops.length ? stops.map((hex) => ({ color: hex, normalized: hex }))
      : plain && plain.alpha >= 0.7 ? [{ color: plain.legacy, normalized: plain.hex.toLowerCase() }] : [];
    for (const candidate of candidates) {
      const chroma = spread(candidate.normalized), step = Math.abs(lightness(candidate.normalized) - page), contrast = Math.max(step, chroma * 100);
      const weight = contrast + (aboveFold ? 1000 : 0) + (chroma >= 0.5 || (chroma >= 0.25 && step >= 30) ? 60 : 0);
      if (contrast >= 30 && weight > (best?.weight ?? 0)) best = { ...candidate, weight, gradient: new Set(stops).size > 1, aboveFold: Boolean(aboveFold) };
    }
  }
  return best && !best.gradient ? { color: best.color, normalized: best.normalized, aboveFold: best.aboveFold } : null;
}

/**
 * Second look at the primary, once the colours of the logo and the manifest are known.
 * Each rule needs a named role for the first pick (ground, ink, quiet button) and evidence for the other colour.
 * `marks` holds the palette with the logo in it when `colors` were read without one, as in the dark theme.
 */
export function settlePrimary(colors: Colors, buttons: Button[] = [], marks: PaletteColor[] = colors.palette ?? []): void {
  const evidence = colors.semanticEvidence?.primary;
  const first = hexOf(colors.semantic?.primary);
  if (!first || evidence?.decision !== 'elected') return;
  const text = hexOf(colors.semantic.text);
  const ground = hexOf(colors.semantic.background);
  const palette = (colors.palette ?? []).filter((entry) => /^#[0-9a-f]{6}$/i.test(entry.normalized));
  const same = (a: string | null | undefined, b: string | null, distance = 3) => Boolean(a && b) && deltaE(a!, b!) < distance;
  const grey = spread(first) < 0.1;
  const least = Math.max(3, (palette.find((entry) => entry.normalized === first)?.count ?? 0) * 0.02);
  const pick = (fits: (entry: PaletteColor) => boolean) => palette
    .filter((entry) => fits(entry) && entry.confidence !== 'low' && !entry.sources?.includes('hover/focus') && spread(entry.normalized) >= 0.25
      && !(declared(entry) && entry.tokens!.every((name) => named(name, STATUS))) && ![first, text].some((hex) => same(entry.normalized, hex, 10)))
    .sort((a, b) => b.count - a.count || spread(b.normalized) - spread(a.normalized) || a.normalized.localeCompare(b.normalized))[0];
  const pickDeclared = () => pick((entry) => declared(entry) && entry.count >= least);
  const looks = buttons.map((button) => button.states?.default);
  const fills = looks.map((look) => solid(look?.backgroundColor));
  // The site itself calls the first pick its own: in the logo, on a button or by the name of the custom property.
  const owned = () => palette.some((entry) => inMark(entry) && same(entry.normalized, first, 5)) || evidence.tokens.some(isBrandName)
    || fills.some((hex) => same(hex, first, 5))
    || (!fills.some((hex) => hex && spread(hex) >= 0.25) && looks.some((look) => parseFloat(look?.border ?? '') > 0 && same(solid(look?.border), first, 5)));

  const isGround = grey && same(first, ground);
  let rule: keyof typeof REASONS;
  let better: Pick<PaletteColor, 'color' | 'normalized' | 'tokens'> | undefined;
  const main = mainButton(buttons, ground, text);
  const onButton = looks.some((look) => [solid(look?.backgroundColor), ...gradientOf(look?.backgroundImage)].some((hex) => same(hex, first, 5)));
  const outlined = looks.some((look) => parseFloat(look?.border ?? '') > 0 && same(solid(look?.border), first, 5));
  const own = marks.some((entry) => inMark(entry) && same(entry.normalized, first, 5)) || evidence.tokens.some(isBrandItself);
  const loose = evidence.rule === 'neutral-rescue-token' && !same(first, text);
  const inked = evidence.rule === 'cta' && same(first, text) && spread(main?.normalized ?? '#000000') >= 0.25 && fills.filter((hex) => same(hex, main!.normalized)).length > 1;
  const prominent = Boolean(main?.aboveFold) && spread(main!.normalized) >= 0.25;
  if (main && !onButton && !own && (prominent || (loose && !outlined) || inked)) {
    rule = 'main-button';
    better = { ...main, tokens: palette.find((entry) => entry.normalized === main.normalized)?.tokens };
  } else if (!isGround && evidence.rule === 'cta' && ground && Math.min(lightness(first), lightness(ground)) > 85 && spread(first) < 0.12) {
    rule = 'not-quiet-button';
    if (!fills.some((hex) => hex && spread(hex) < 0.1 && lightness(hex) < 50)) better = pickDeclared() ?? pick(inMark);
  } else if (isGround || (same(first, text) && ['token', 'chromatic', 'neutral-rescue-token'].includes(evidence.rule ?? '') && !owned())) {
    rule = isGround ? 'not-background' : 'not-text';
    better = pick((entry) => inMark(entry) && declared(entry)) ?? (grey ? pickDeclared() : undefined) ?? pick(inMark);
  } else return;
  if (!better) return;

  const { normalized } = better;
  colors.semantic.primary = better.color;
  colors.semanticEvidence!.primary = {
    ...evidence, rule, reason: REASONS[rule], tokens: better.tokens ?? [],
    alternates: [{ color: first, count: palette.find((entry) => entry.normalized === first)?.count ?? 0, sources: [] }, ...evidence.alternates.filter(({ color }) => color !== normalized)],
  };
  followPrimary(colors);
}

/** The variant marks and the accent are relative to the primary, so they follow it when it moves. */
export function followPrimary(colors: Colors): void {
  const primary = hexOf(colors.semantic.primary);
  const accent = hexOf(colors.semantic.accent);
  colors.palette = markVariants(colors.palette, primary);
  if (accent && markVariants([{ color: accent }], primary)[0].variantOf) {
    delete colors.semantic.accent;
    delete colors.semanticEvidence?.accent;
  }
}

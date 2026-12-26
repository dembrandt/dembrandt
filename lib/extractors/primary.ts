import { normalizeCssColor } from '../color-parse.js';
import { convertColor, deltaE } from '../colors.js';
import { markVariants } from './colors.js';
import type { Colors, PaletteColor } from '../types.js';

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const spread = (hex: string) => { const c = channels(hex); return (Math.max(...c) - Math.min(...c)) / 255; };
const lightness = (hex: string) => parseFloat(/[\d.]+/.exec(convertColor(hex)?.lch ?? '')?.[0] ?? '0');
const hexOf = (value: unknown): string | null => (typeof value === 'string' && convertColor(value)?.hex.toLowerCase()) || null;

const inMark = (entry: PaletteColor) => (entry.sources ?? []).some((source) => source === 'logo' || source === 'manifest:theme_color');
const declared = (entry: PaletteColor) => Boolean(entry.tokens?.length);
const wordsOf = (name: string) => name.replace(/([a-z\d])([A-Z])/g, '$1-$2').toLowerCase().split(/[^a-z\d]+/);
const named = (name: string, meaning: RegExp) => wordsOf(name).some((word) => meaning.test(word));
const STATUS = /^(errors?|danger|destructive|invalid|required|warn|warning|success|info|sale|alert|status|chart|critical|positive|negative)$/;
export const isBrandName = (name: string) => named(name, /^(brand|primary)$/) && !named(name, /^(text|fg|foreground|on|ink|copy|content|font|body)$/);
/** The colour in a fill or a border, in any notation. Null when it is mostly see-through. */
const solid = (value = '') => {
  const color = normalizeCssColor(/[a-z-]+\([^)]*\)|#[0-9a-f]{3,8}/i.exec(value)?.[0] ?? '');
  return color && color.alpha >= 0.5 ? color.hex.toLowerCase() : null;
};

const REASONS = {
  'not-background': 'the first pick is the page background, replaced by a declared or logo colour',
  'not-quiet-button': 'the first pick is a pale button fill, replaced by a declared or logo colour',
  'not-text': 'the first pick is the colour of the text, replaced by a declared or logo colour',
};

interface Button { states?: { default?: { backgroundColor?: string; border?: string } } }

/**
 * Second look at the primary, once the colours of the logo and the manifest are known.
 * Each rule needs a named role for the first pick (ground, ink, quiet button) and evidence for the other colour.
 */
export function settlePrimary(colors: Colors, buttons: Button[] = []): void {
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
  let better: PaletteColor | undefined;
  if (!isGround && evidence.rule === 'cta' && ground && Math.min(lightness(first), lightness(ground)) > 85 && spread(first) < 0.12) {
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

import { convertColor, deltaE } from '../colors.js';
import { markVariants } from './colors.js';
import type { Colors, PaletteColor } from '../types.js';

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const spread = (hex: string) => { const c = channels(hex); return (Math.max(...c) - Math.min(...c)) / 255; };
const lightness = (hex: string) => parseFloat(/[\d.]+/.exec(convertColor(hex)?.lch ?? '')?.[0] ?? '0');
const hexOf = (value: unknown) => (typeof value === 'string' && convertColor(value)?.hex.toLowerCase()) || null;

const inMark = (entry: PaletteColor) => (entry.sources ?? []).some((source) => /logo|^manifest:/i.test(source));
const declared = (entry: PaletteColor) => Boolean(entry.tokens?.length);
const MEANING = /error|danger|warn|success|info|sale|alert|status|chart|critical|positive|negative/i;
/** Seen more than once, not only on hover, and not a status or chart colour. */
const inUse = (entry: PaletteColor) => entry.confidence !== 'low' && entry.count > 1 && !(entry.sources ?? []).includes('hover/focus')
  && !(declared(entry) && entry.tokens!.every((name) => MEANING.test(name)));

const REASONS = {
  'not-background': 'the first pick is the page background, replaced by the most used declared or logo colour',
  'not-quiet-button': 'the first pick is a pale button fill, replaced by the most used declared colour',
  'not-text': 'the first pick is the colour of the text, replaced by the most used declared or logo colour',
  'logo-token': 'a colour of the logo that is also declared as a custom property',
};

/**
 * Second look at the primary, once the colours of the logo and the manifest are known.
 * Each rule needs a named role for the first pick (ground, ink, quiet button) and evidence for the other colour.
 */
export function settlePrimary(colors: Colors, buttons: { states?: { default?: { backgroundColor?: string } } }[] = []): void {
  const evidence = colors.semanticEvidence?.primary;
  const first = hexOf(colors.semantic?.primary);
  if (!first || evidence?.decision !== 'elected') return;
  const text = hexOf(colors.semantic.text);
  const ground = hexOf(colors.semantic.background);
  const palette = (colors.palette ?? []).filter((entry) => /^#[0-9a-f]{6}$/i.test(entry.normalized));
  const pick = (fits: (entry: PaletteColor) => boolean) => palette
    .filter((entry) => inUse(entry) && fits(entry) && spread(entry.normalized) >= 0.25 && [first, text].every((hex) => !hex || deltaE(entry.normalized, hex) >= 10))
    .sort((a, b) => b.count - a.count || spread(b.normalized) - spread(a.normalized) || a.normalized.localeCompare(b.normalized))[0];
  const near = (value: string | null, distance: number) => Boolean(value) && deltaE(value!, first) < distance;
  // The site itself calls the first pick its own: in the logo, on a button or by the name of the custom property.
  const owned = palette.some((entry) => inMark(entry) && near(entry.normalized, 5)) || evidence.tokens.some((name) => /(^|-)(brand|primary)(-|$)/i.test(name))
    || buttons.some((button) => near(hexOf(button.states?.default?.backgroundColor), 5));

  let rule: keyof typeof REASONS;
  let better: PaletteColor | undefined;
  if (ground && deltaE(first, ground) < 3 && spread(first) < 0.1) {
    rule = 'not-background';
    better = pick((entry) => declared(entry) || inMark(entry));
  } else if (evidence.rule === 'cta' && ground && Math.min(lightness(first), lightness(ground)) > 85 && spread(first) < 0.12) {
    rule = 'not-quiet-button';
    better = pick(declared);
  } else if (!owned && !['class', 'cta', 'monochrome-cta', 'neutral-rescue-cta'].includes(evidence.rule ?? '')) {
    const isText = text !== null && deltaE(first, text) < 3;
    rule = isText ? 'not-text' : 'logo-token';
    better = pick((entry) => inMark(entry) && declared(entry) && (isText || !near(entry.normalized, 20)));
    if (isText) better ??= (spread(first) < 0.1 ? pick(declared) : undefined) ?? pick(inMark);
  }
  if (!better) return;

  colors.semantic.primary = better.color;
  colors.semanticEvidence!.primary = {
    ...evidence, rule: rule!, reason: REASONS[rule!], tokens: better.tokens ?? [],
    alternates: evidence.alternates.filter(({ color }) => color !== better!.normalized),
  };
  colors.palette = markVariants(colors.palette, better.normalized);
  const accent = hexOf(colors.semantic.accent);
  if (accent && deltaE(accent, better.normalized) < 15) delete colors.semantic.accent;
}

/**
 * shadcn/ui theme block. A slot is written only when the page supplied a value;
 * an omitted slot keeps shadcn's own default rather than an invention that
 * reads as measured once it is in the file.
 */
import { parseCssColor } from '../color-parse.js';
import { contrastRatio, convertColor, relativeLuminance } from '../colors.js';
import type { Colors, CssState, PaletteColor } from '../types.js';
import { fontStack, type TypographyStyleInput } from './tailwind.js';

export const SHADCN_SLOTS = [
  'background',
  'foreground',
  'card',
  'card-foreground',
  'popover',
  'popover-foreground',
  'primary',
  'primary-foreground',
  'secondary',
  'secondary-foreground',
  'muted',
  'muted-foreground',
  'accent',
  'accent-foreground',
  'destructive',
  'border',
  'input',
  'ring',
] as const;

export type ShadcnSlot = (typeof SHADCN_SLOTS)[number];

export type ThemeSlots = Partial<Record<ShadcnSlot, string>>;
export interface Themes {
  light: ThemeSlots;
  dark?: ThemeSlots;
}

type InputLook = { states?: { default?: CssState; focus?: CssState } };

export interface ShadcnInput {
  themes?: Themes;
  url?: string;
  colors?: Colors;
  typography?: { styles?: TypographyStyleInput[] };
  borders?: { combinations?: { color?: string; count?: number }[] };
  borderRadius?: { values?: { value?: string; confidence?: string; count?: number }[] };
  components?: {
    badges?: { all?: { backgroundColor?: string; color?: string }[] } | { backgroundColor?: string; color?: string }[];
    inputs?: Record<string, InputLook[]> | { text?: InputLook[] } | InputLook[];
  };
  meta?: { flags?: Record<string, unknown>; degraded?: string[] };
}

export interface ShadcnOptions {
  version?: string;
  dark?: boolean;
  format?: 'oklch' | 'hex' | 'rgb';
}

function onColorOf(palette: PaletteColor[], value?: string | null): string | null {
  if (!value) return null;
  const entry = palette.find((p) => p.color === value || p.normalized === value);
  return entry?.onColor ?? null;
}

function firstInputStates(input: ShadcnInput): InputLook['states'] | null {
  const inputs = input.components?.inputs ?? {};
  const groups: InputLook[][] = Array.isArray(inputs) ? [] : Object.values(inputs);
  for (const group of groups) {
    for (const entry of group ?? []) {
      if (entry?.states?.default) return entry.states;
    }
  }
  return null;
}

function ringFrom(boxShadow?: string): string | null {
  return /(rgba?\([^)]*\)|#[0-9a-f]{3,8})/i.exec(boxShadow ?? '')?.[1] ?? null;
}

const READABLE = 3;
const PILL_PX = 50;

const isCorner = (value: string) => !value.includes(' ') && !value.includes('%') && parseFloat(value) < PILL_PX;

/** shadcn's --radius is one length that cards share, never a multi-corner shorthand, a pill or a circle. */
function baseRadius(input: ShadcnInput): string | null {
  const values = input.borderRadius?.values ?? [];
  // values arrive sorted by length, so the first is the smallest, not the one
  // the page actually uses.
  const usable = values
    .filter((v) => v.confidence !== 'low' && v.value && isCorner(v.value.trim()))
    .sort((a, b) => (b.count ?? 0) - (a.count ?? 0));
  return usable[0]?.value ?? null;
}

export function collectShadcnSlots(input: ShadcnInput): Partial<Record<ShadcnSlot, string>> {
  const semantic = input.colors?.semantic ?? {};
  const palette = input.colors?.palette ?? [];
  const surfaces = palette.filter((p) => p.role === 'surface' && !p.sources?.includes('web component'));
  const badges = input.components?.badges;
  const badge = Array.isArray(badges) ? undefined : badges?.all?.[0];
  const states = firstInputStates(input);
  const border = input.borders?.combinations?.[0];

  const slots: Partial<Record<ShadcnSlot, string>> = {};
  const set = (slot: ShadcnSlot, value?: string | null) => {
    if (value) slots[slot] = value;
  };

  set('background', semantic.background);
  set('foreground', semantic.text);
  set('primary', semantic.primary);
  set('primary-foreground', onColorOf(palette, semantic.primary));
  set('secondary', semantic.secondary);
  set('secondary-foreground', onColorOf(palette, semantic.secondary));
  set('accent', semantic.accent);
  set('accent-foreground', onColorOf(palette, semantic.accent));

  const card = cardOf(surfaces, semantic.background);
  set('card', card?.color);
  set('card-foreground', card?.onColor);

  set('muted', badge?.backgroundColor);
  set('muted-foreground', badge?.color);
  set('border', border?.color);
  set('input', states?.default?.borderColor ?? borderColorOf(states?.default?.border));
  set('ring', ringFrom(states?.focus?.boxShadow));

  return slots;
}

export type Canvas = { background: string; text: string; ownText: boolean; words: string } | null;

/** Both themes, or only light when the page looks the same in both. The canvas counts when only it changes its fill. */
export function readThemes(light: ShadcnInput, dark: ShadcnInput, lightCanvas: Canvas, darkCanvas: Canvas): Themes {
  const [day, night] = [light.colors?.semantic, dark.colors?.semantic];
  if (day?.background && day.background === night?.background && (lightCanvas || darkCanvas)) {
    // A wrapper can have a fill in one theme only. In the other, body shows through.
    const body = (semantic: typeof day) => ({ background: semantic?.background ?? '', text: semantic?.text ?? '', ownText: false, words: semantic?.text ?? '' });
    const [lit, dim] = [lightCanvas ?? body(day), darkCanvas ?? body(night)];
    // Content added between the reads can also hide a wrapper, which would turn the themes around.
    if ((luminance(dim.background) ?? 0) < (luminance(lit.background) ?? 1)) [lightCanvas, darkCanvas] = [lit, dim];
  }
  if (day?.background === night?.background && lightCanvas && darkCanvas && lightCanvas.background !== darkCanvas.background) {
    // The text colour that follows the theme: one the canvas sets itself, else of body, else the one most of its text has.
    const own = lightCanvas.ownText || darkCanvas.ownText;
    const [byDay, byNight] = [...(own ? [[lightCanvas.text, darkCanvas.text]] : []), [day?.text, night?.text], [lightCanvas.text, darkCanvas.text], [lightCanvas.words, darkCanvas.words]].find(([a, b]) => a !== b) ?? [day?.text, night?.text];
    const on = (look: ShadcnInput, background: string, text?: string | null) => collectShadcnSlots({ ...look, colors: { ...look.colors, semantic: { ...look.colors?.semantic, background, text } } as Colors });
    return { light: on(light, lightCanvas.background, byDay), dark: on(dark, darkCanvas.background, byNight) };
  }
  const themes = { light: collectShadcnSlots(light), dark: collectShadcnSlots(dark) };
  const changed = (slots: ShadcnSlot[]) => slots.filter((slot) => themes.light[slot] !== themes.dark[slot]).length;
  // One detail can change by itself between the two reads, as in a carousel.
  const switched = changed(['background', 'foreground']) > 0 || changed(['card', 'border', 'input', 'muted']) > 1;
  return switched ? themes : { light: themes.light };
}

/** A raised surface sits near the page in lightness; anything else puts white cards on a dark page. */
function cardOf(surfaces: PaletteColor[], background?: string | null): PaletteColor | null {
  const candidates = surfaces.filter((s) => s.color && s.color !== background);
  const pageL = background ? luminance(background) : null;
  if (pageL === null) return candidates[0] ?? null;
  return candidates
    .map((s) => ({ s, distance: Math.abs((luminance(s.color as string) ?? 1) - pageL) }))
    .filter((x) => x.distance <= 0.25)
    .sort((a, b) => a.distance - b.distance)[0]?.s ?? null;
}

function luminance(value: string): number | null {
  const hex = convertColor(value)?.hex;
  return hex ? relativeLuminance(hex) : null;
}

export function unreadable({ background, foreground }: Partial<Record<ShadcnSlot, string>>): boolean {
  const [text, page] = [foreground && overPage(foreground, background), background].map((value) => convertColor(value)?.hex);
  return (contrastRatio(text ?? '', page ?? '') ?? READABLE) < READABLE;
}

/** The colour a translucent value shows on the page. Theme editors drop the alpha, which turns a faint border solid. */
function overPage(value: string, page?: string): string {
  const [top, under] = [parseCssColor(value), parseCssColor(page ?? '')];
  if (!top || !under || top.a >= 1 || under.a < 1) return value;
  const mix = (a: number, b: number) => Math.round(a * top.a + b * (1 - top.a));
  return `rgb(${mix(top.r, under.r)}, ${mix(top.g, under.g)}, ${mix(top.b, under.b)})`;
}

function borderColorOf(shorthand?: string): string | null {
  if (!shorthand) return null;
  return /(rgba?\([^)]*\)|#[0-9a-f]{3,8})/i.exec(shorthand)?.[1] ?? null;
}

const SERIF = /(?<!sans[- ]?)serif|georgia|times|garamond|palatino|cambria|baskerville|didot|bodoni|merriweather|playfair/i;

/** The extractor names the page's main text 'body' and its code font 'mono'. */
function fontsOf(input: ShadcnInput): [string, string][] {
  const styles = input.typography?.styles ?? [];
  return ([['font-sans', 'body', 'sans-serif'], ['font-mono', 'mono', 'monospace']] as const).flatMap(([slot, context, generic]) => {
    // Styles arrive sorted by size, so the first is the largest, not the one the page uses most.
    const uses = new Map<string, number>();
    const own = styles.filter((s) => s.context === context && fontStack(s));
    for (const s of own) uses.set(fontStack(s), (uses.get(fontStack(s)) ?? 0) + (Number(s.count) || 1));
    const style = own.sort((a, b) => (uses.get(fontStack(b)) ?? 0) - (uses.get(fontStack(a)) ?? 0))[0];
    const stack = style && fontStack(style);
    // The extractor drops the generic family, so a serif is told by its name.
    return stack ? [[slot, `${stack}, ${slot === 'font-sans' && SERIF.test(stack) ? 'serif' : generic}`] as [string, string]] : [];
  });
}

function measureBlock(slots: ThemeSlots, format: string) {
  const hidden = unreadable(slots);
  // shadcn writes muted text straight on the page, not only on the muted fill it was measured on.
  const faint = !hidden && Boolean(slots['muted-foreground']) && unreadable({ background: slots.background, foreground: slots['muted-foreground'] });
  const left: ShadcnSlot[] = hidden ? ['background', 'foreground'] : faint ? ['muted', 'muted-foreground'] : [];
  const page = hidden ? undefined : slots.background;

  const render = (measured: string): string => {
    const value = overPage(measured, page);
    const converted = convertColor(value);
    if (converted?.hasAlpha) return value;
    if (format === 'oklch' && converted?.oklch) return converted.oklch;
    if (format === 'hex' && converted?.hex) return converted.hex;
    return value;
  };

  const observed = SHADCN_SLOTS.filter((slot) => slots[slot]);
  const missing = SHADCN_SLOTS.filter((slot) => !slots[slot]);
  const vars = observed
    .filter((slot) => !left.includes(slot))
    .map((slot): [string, string] => [slot, render(slots[slot] as string)]);
  const notes = [`${observed.length} of ${SHADCN_SLOTS.length} slots were observed on the page.`];
  if (missing.length) notes.push(`Not observed, so left to shadcn defaults: ${missing.join(', ')}.`);
  if (hidden) notes.push('Left out, because the text cannot be read on it: background, foreground.');
  if (faint) notes.push('Left out, because the text cannot be read on the page: muted, muted-foreground.');
  return { vars, notes };
}

function measureTheme(input: ShadcnInput, options: ShadcnOptions) {
  const darkMeasured = Boolean(input.meta?.flags?.darkMode) && !input.meta?.degraded?.includes('dark-mode');
  const themes: Partial<Themes> = (options.dark === undefined && input.themes)
    || { [(options.dark ?? darkMeasured) ? 'dark' : 'light']: collectShadcnSlots(input) };
  const blocks = (['light', 'dark'] as const).flatMap((name) => {
    const slots = themes[name];
    return slots ? [{ name, ...measureBlock(slots, options.format ?? 'oklch') }] : [];
  });
  const slots = [...new Set(blocks.flatMap(({ vars }) => vars.map(([slot]) => slot)))];
  const fonts = fontsOf(input);
  const radius = baseRadius(input);
  if (radius) blocks[0].vars.push(['radius', radius]);

  const notes = [
    `shadcn/ui theme, measured from ${input.url ?? 'the page'}.`,
    `Written by dembrandt${options.version ? ' ' + options.version : ''}.`,
    ...blocks.flatMap((block) => block.notes.map((note) => (blocks.length > 1 ? `${block.name}: ${note}` : note))),
  ];
  if (themes === input.themes && !themes.dark) notes.push('The page looks the same in dark mode, so there is no .dark block.');
  if (fonts.length) notes.push('Fonts are named here, not loaded. Load them in your project.');

  return { blocks, slots, fonts, radius, notes };
}

/** The same theme as a registry item, which `npx shadcn add ./theme.json` installs. */
export function generateShadcnRegistryItem(input: ShadcnInput, options: ShadcnOptions = {}): string {
  const { blocks, fonts, notes } = measureTheme(input, options);
  const host = URL.canParse(input.url ?? '') ? new URL(input.url as string).hostname : 'measured';
  return JSON.stringify({
    $schema: 'https://ui.shadcn.com/schema/registry-item.json',
    name: `${host.replace(/[^a-z0-9]+/gi, '-')}-theme`,
    type: 'registry:theme',
    description: notes.join(' '),
    cssVars: Object.fromEntries([['theme', fonts], ...blocks.map(({ name, vars }) => [name, vars] as const)]
      .filter(([, vars]) => vars.length)
      .map(([name, vars]) => [name, Object.fromEntries(vars as [string, string][])])),
  }, null, 2) + '\n';
}

export function generateShadcnTheme(input: ShadcnInput, options: ShadcnOptions = {}): string {
  const { blocks, slots, fonts, radius, notes } = measureTheme(input, options);

  const lines: string[] = [];
  lines.push('/* ' + notes.join('\n * '));
  lines.push(' */');
  lines.push('');
  // Fonts are the same in both themes, so a file with only .dark still names them for the whole page.
  const written = fonts.length && blocks[0].name === 'dark' ? [{ name: 'light', vars: [] }, ...blocks] : blocks;
  written.forEach(({ name, vars }) => {
    lines.push((name === 'dark' ? '.dark' : ':root') + ' {');
    for (const [slot, value] of [...vars, ...(name === 'light' ? fonts : [])]) lines.push(`  --${slot}: ${value};`);
    lines.push('}');
    lines.push('');
  });

  // Required under Tailwind v4: without it the file looks complete and does nothing.
  lines.push('@theme inline {');
  for (const slot of slots) lines.push('  --color-' + slot + ': var(--' + slot + ');');
  for (const [name] of fonts) lines.push(`  --${name}: var(--${name});`);
  if (radius) {
    // max() keeps the ladder valid on a small base: calc(1px - 4px) is a
    // negative radius, which the browser drops.
    lines.push('  --radius-sm: max(0px, calc(var(--radius) - 4px));');
    lines.push('  --radius-md: max(0px, calc(var(--radius) - 2px));');
    lines.push('  --radius-lg: var(--radius);');
    lines.push('  --radius-xl: calc(var(--radius) + 4px);');
  }
  lines.push('}');
  lines.push('');

  return lines.join('\n');
}

import { count } from '../plural.js';
/**
 * DESIGN.md generator
 *
 * Converts dembrandt extraction results into Google's DESIGN.md draft format:
 * YAML design tokens in front matter plus ordered markdown rationale sections.
 */
import { parseCssColor } from '../color-parse.js';
import { convertColor, deltaE, passesAA } from '../colors.js';
import type { SemanticEvidence, WcagPair } from '../types.js';
import type { ShadcnSlot } from './shadcn.js';
import { renderableHeight } from '../extractors/control-box.js';
import { mostUsed, mostUsedBreakpoints, uniformRadius } from './tailwind.js';

/**
 * The @google/design.md release this emitter is known to satisfy.
 *
 * DESIGN.md is a format owned upstream, not by us, so conformance is something
 * we verify rather than define. The spec is pre-1.0, which means a minor bump
 * is where it is allowed to break: sections can be reordered, token types
 * narrowed, component properties dropped. `npm run design-md:check` compares
 * this against the published latest, and `test/design-md-lint.test.ts` runs the
 * real linter over real emitter output, so a spec change surfaces as a failing
 * gate rather than as a user discovering our export no longer validates.
 *
 * This records conformance, which is a different decision from which version we
 * install.
 *
 * Bump this only after the lint test passes against the new release.
 */
export const DESIGN_MD_TARGET_SPEC = '0.5';

/** Page text stays on one line, so a site cannot write headings of its own into the file. */
function singleLine(value: any): any {
  if (typeof value === 'string') return value.replace(/[\p{Cc}\p{Cf}\u2028\u2029<>`]+/gu, ' ').slice(0, 2000);
  if (Array.isArray(value)) return value.filter((entry) => entry != null).map(singleLine);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, singleLine(child)]));
  return value;
}

/** A name the page chose: letters and simple punctuation, and too short to hold instructions. */
function plainName(value, limit = 60) {
  const words = String(value ?? '').replace(/[^\p{L}\p{M}\p{N} .,&'’|:·+!?_-]+/gu, ' ').replace(/ +/g, ' ').trim();
  return words.length <= limit && words.split(' ').length <= 8 ? words : '';
}

export function generateDesignMd(extraction: any, options: { version?: string } = {}) {
  const result = singleLine(extraction);
  const domain = getDomain(result);
  const name = getName(result, domain);
  const colorRoles = buildColorRoles(result);
  const typographyTokens = buildTypographyTokens(result);
  const spacingTokens = buildSpacingTokens(result);
  const roundedTokens = buildRoundedTokens(result);
  const componentTokens = buildComponentTokens(result, colorRoles, roundedTokens, typographyTokens);
  const themes = buildThemeColors(result);
  const colors = { ...colorRoles, ...nameOtherColors(result, colorRoles, componentTokens) };

  const frontMatter = compactObject({
    name,
    description: `Design tokens extracted from ${result.url ?? domain}`,
    colors: hasKeys(colors) || themes ? { ...colors, ...themes } : null,
    typography: hasKeys(typographyTokens) ? typographyTokens : null,
    spacing: hasKeys(spacingTokens) ? spacingTokens : null,
    rounded: hasKeys(roundedTokens) ? roundedTokens : null,
    motion: buildMotionTokens(result),
    components: hasKeys(componentTokens) ? componentTokens : null,
  });

  const sections = [
    '# Design System',
    buildOverviewSection(domain, result),
    hasKeys(colors) || result.colors?.semanticEvidence?.primary ? buildColorsSection(result, colorRoles, colors, result.colors?.semanticEvidence, gradedPairs(result), Number(result.wcagUngraded) || 0, themes) : null,
    hasKeys(typographyTokens) ? buildTypographySection(result, typographyTokens) : null,
    hasLayoutEvidence(result, spacingTokens) ? buildLayoutSection(result, spacingTokens) : null,
    hasElevationEvidence(result) ? buildElevationSection(result) : null,
    hasKeys(roundedTokens) ? buildShapesSection(roundedTokens) : null,
    buildMotionSection(result),
    buildVoiceSection(result, colorRoles),
    buildComponentsSection(result, colorRoles),
    buildRulesSection(result, colorRoles),
  ].filter(Boolean);

  const version = result.meta?.dembrandtVersion ?? options.version;
  const attribution = `<!-- dembrandt${version ? ` v${version}` : ''} -->`;

  return `---\n${toYaml(frontMatter)}---\n\n${sections.join('\n\n')}\n\n${attribution}\n`;
}

function getDomain(result) {
  try {
    return new URL(result.url).hostname.replace('www.', '');
  } catch {
    return result.url ?? 'unknown';
  }
}

function getName(result, domain) {
  return plainName(result.siteName) || domain;
}

function buildOverviewSection(domain, result) {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(result.extractedAt ?? '')?.[0];
  const { width, height } = result.meta?.viewport ?? {};
  const measured = day ? ` Measured on ${day}${Number.isFinite(width) && Number.isFinite(height) ? ` at ${width}x${height} px` : ''}.` : '';
  return `## Overview\nDesign tokens extracted from ${domain}. The YAML front matter contains machine-readable values observed by Dembrandt when available; the sections below summarize the extracted evidence without redesigning or correcting the source site.${measured} ${width <= 500 ? 'The desktop layout' : 'The phone layout'} is not measured: do not present values for it as the site's own.`;
}

function buildColorRoles(result) {
  const semantic = result.colors?.semantic;
  const palette = result.colors?.palette;

  const allCandidates = new Map();
  const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lumOf = (hex: string) => { const [r, g, b] = channels(hex); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const addCandidate = (raw, source) => {
    if (raw == null) return;
    if (isTransparentColor(raw)) return;
    const parsed = convertColor(String(raw));
    if (!parsed) return;
    const hex = normalizeHex(parsed.hex);
    const [r, g, b] = channels(hex);
    const lum = lumOf(hex);
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    if (!allCandidates.has(hex)) allCandidates.set(hex, { hex, lum, sat, source });
  };

  const highConf = palette?.filter(c => c.confidence === 'high' || c.confidence === 'medium') ?? [];
  for (const c of (highConf.length ? highConf : palette ?? [])) addCandidate(c.normalized || c.color, 'palette');
  for (const btn of result.components?.buttons ?? []) {
    const state = btn.states?.default ?? btn;
    const bg = state.backgroundColor;
    if (bg && bg !== 'transparent' && !isTransparentColor(bg)) addCandidate(bg, 'button');
  }
  for (const link of Array.isArray(result.components?.links) ? result.components.links : []) addCandidate(link.color, 'link');

  const roles: Record<string, any> = {};
  if (semantic && (Object.values(semantic) as any[]).some(Boolean)) {
    for (const [role, val] of (Object.entries(semantic) as any[])) {
      const hex = toHex(typeof val === 'string' ? val : val?.color);
      if (hex) roles[sanitizeTokenName(role)] = hex;
    }
  }

  if (allCandidates.size) {
    const confScore = { high: 3, medium: 2, low: 1 };
    const paletteConf = new Map();
    for (const c of palette ?? []) {
      const hex = toHex(c.normalized || c.color);
      if (hex) paletteConf.set(hex, confScore[c.confidence] ?? 0);
    }

    const ranked = Array.from(allCandidates.values())
      .map(c => ({
        ...c,
        rank: c.sat * 100 + (paletteConf.get(c.hex) ?? 0),
      }))
      .sort((a: any, b: any) => b.rank - a.rank);

    const deduped = [];
    for (const c of ranked) {
      const tooClose = deduped.some(d => deltaE(c.hex, d.hex) < 15);
      if (!tooClose) deduped.push(c);
    }

    const used = new Set((Object.values(roles) as any[]).map(h => h?.toLowerCase()));
    const byRank = [...deduped].sort((a: any, b: any) => b.rank - a.rank);
    const byLum = [...deduped].sort((a: any, b: any) => a.lum - b.lum);

    const pick = (arr) => {
      const c = arr.find(x => !used.has(x.hex.toLowerCase()));
      if (c) {
        used.add(c.hex.toLowerCase());
        return c.hex;
      }
      return null;
    };

    if (!roles.primary && result.colors?.semanticEvidence?.primary?.decision !== 'refused') roles.primary = pick(byRank);
    roles.surface ??= roles.background ?? pick([...byLum].reverse());
    const readableText = roles.text && !(roles.surface && Math.abs(lumOf(roles.text) - lumOf(roles.surface)) < 0.3) ? roles.text : null;
    roles['on-surface'] ??= readableText ?? pick(roles.surface && lumOf(roles.surface) < 0.5 ? [...byLum].reverse() : byLum);
  }
  if (roles.secondary === roles.primary) delete roles.secondary;

  return compactObject({
    primary: roles.primary,
    secondary: roles.secondary,
    tertiary: roles.tertiary ?? roles.accent,
    surface: roles.surface ?? roles.background,
    'on-surface': roles['on-surface'] ?? roles.text,
    error: roles.error,
  }) ?? {};
}

type ThemeColors = Record<'light' | 'dark', Record<string, string>>;

const THEME_ROLES: [ShadcnSlot, string][] = [
  ['background', 'surface'], ['foreground', 'on-surface'], ['card', 'surface-container'], ['card-foreground', 'on-surface-container'],
  ['primary', 'primary'], ['primary-foreground', 'on-primary'], ['secondary', 'secondary'], ['secondary-foreground', 'on-secondary'],
  ['accent', 'tertiary'], ['accent-foreground', 'on-tertiary'], ['border', 'outline'],
];

/** The colours of each theme under their own group, when the run measured both. */
function buildThemeColors(result): ThemeColors | null {
  const { light, dark } = result.themes ?? {};
  if (!light || !dark) return null;
  const group = (slots) => compactObject(Object.fromEntries(THEME_ROLES.map(([slot, role]) => [role, hexWithAlpha(slots[slot])])));
  const themes = { light: group(light), dark: group(dark) };
  return themes.light && themes.dark ? themes : null;
}

const HUES: [number, string][] = [[15, 'red'], [45, 'orange'], [70, 'yellow'], [165, 'green'], [200, 'cyan'], [255, 'blue'], [290, 'purple'], [345, 'pink'], [360, 'red']];

/** A hue and a tone from 0 (black) to 100 (white), so the name says what the colour looks like. */
function colorName(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const max = Math.max(r, g, b);
  const spread = max - Math.min(r, g, b);
  const tone = Math.round(parseFloat(/[\d.]+/.exec(convertColor(hex)?.lch ?? '')?.[0] ?? '0'));
  if (max === 0) return 'black';
  if (max - spread === 255) return 'white';
  if (spread < 16) return `grey-${tone}`;
  const hue = ((max === r ? (g - b) / spread : max === g ? 2 + (b - r) / spread : 4 + (r - g) / spread) * 60 + 360) % 360;
  return `${HUES.find(([end]) => hue <= end)[1]}-${tone}`;
}

/** Names the palette and every solid component colour that has no role, and points the components at the names. */
function nameOtherColors(result, colorRoles, components) {
  const named: Record<string, string> = {};
  const taken = new Set(Object.values(colorRoles));
  const name = (hex: string) => {
    if (taken.has(hex)) return;
    taken.add(hex);
    const base = colorName(hex);
    let key = base;
    for (let i = 2; key in named; i++) key = `${base}-${i}`;
    named[key] = hex;
  };
  for (const entry of list(result.colors?.palette)) {
    const hex = toHex(entry.normalized || entry.color);
    if (hex && entry.confidence !== 'low') name(hex);
  }
  for (const token of Object.values(components) as Record<string, string>[]) {
    for (const key of ['backgroundColor', 'textColor'].filter((prop) => /^#.{6}$/.test(token[prop] ?? ''))) {
      name(token[key]);
      token[key] = tokenReferenceForColor(token[key], named);
    }
  }
  return named;
}

const ROLE_SIZES = {
  headline: ['display', 'lg', 'md', 'sm', 'xs', 'xxs'],
  display: ['lg', 'md', 'sm'],
  label: ['lg', 'md', 'sm', 'xs', 'xxs'],
  body: ['xxxl', 'xxl', 'xl', 'lg', 'md', 'sm', 'xs', 'xxs'],
  code: ['xl', 'lg', 'md', 'sm', 'xs'],
};
const ROLE_LIMITS = { headline: 4, display: 2, label: 3, body: 4, code: 2 };
const LARGEST_BODY = 24;
const MONOSPACE = /mono(?!t)|courier|consolas|menlo/i;

/** One entry per look: the same font, size and weight in a link and a paragraph is one text style. */
function textStyles(result) {
  const looks = new Map<string, { token: any; role: string; count: number; roleCount: number; caps: number }>();
  const styles = [...(result.typography?.styles ?? [])].sort((a, b) => (b.count ?? 0) - (a.count ?? 0));
  const allMono = styles.every((style) => MONOSPACE.test(style.fontFamily ?? style.family ?? ''));
  for (const style of styles) {
    const token = compactObject({
      fontFamily: normalizeFontFamily(style.fontFamily ?? style.family),
      fontSize: oneDecimal(normalizeDimension(style.fontSize ?? style.size)),
      fontWeight: normalizeFontWeight(style.fontWeight ?? style.weight),
      lineHeight: normalizeLineHeight(style.lineHeight, style.size),
      letterSpacing: normalizeDimension(style.letterSpacing ?? style.spacing),
      fontFeature: normalizeFontFeature(style.fontFeatures ?? style.fontFeature),
    });
    if (!token || !token.fontFamily && !token.fontSize || parseFloat(token.fontSize) === 0) continue;
    const key = `${token.fontFamily}|${token.fontSize}|${token.fontWeight}`;
    const plain = typographyTokenName(style);
    const named = plain.startsWith('body') && parseFloat(token.fontSize) * (/em$/.test(token.fontSize) ? 16 : 1) > LARGEST_BODY ? 'display-lg' : plain;
    const role = !allMono && MONOSPACE.test(token.fontFamily) && !named.startsWith('headline') ? 'code-md' : named;
    const title = role === 'headline-display' && parseFloat(token.fontSize) >= 24;
    const count = style.count || 1;
    const caps = style.transform === 'uppercase' ? count : -count;
    const look = looks.get(key);
    if (!look) looks.set(key, { token, role, count, roleCount: count, caps });
    else {
      look.count += count;
      look.caps += caps;
      const prose = role.startsWith('body') && look.role.startsWith('label') && count * 4 >= look.roleCount;
      if (prose) look.token = token;
      if (title || prose || role.startsWith('headline') && !look.role.startsWith('headline') && count * 2 >= look.roleCount) look.role = role;
    }
  }
  return [...looks.values()];
}

/** The page title and the most used looks of each role, named from large to small. */
function buildTypographyTokens(result) {
  const all = textStyles(result);
  const px = (look) => parseFloat(look.token.fontSize) || 0;
  const isTitle = (look) => look.role === 'headline-display' ? 1 : 0;
  const extra = [];
  const named = Object.entries(ROLE_LIMITS).flatMap(([group, limit]) => {
    const sizes = new Map<string, any>();
    const looks = all.filter(({ role }) => role.startsWith(group)).sort((a, b) => isTitle(b) - isTitle(a) || b.count - a.count || px(b) - px(a));
    for (const look of looks) {
      const key = `${look.token.fontFamily}|${look.token.fontSize}`;
      if (!sizes.has(key) && !(isTitle(look) && [...sizes.values()].filter(isTitle).length > 1)) sizes.set(key, look);
    }
    const kept = [...sizes.values()].slice(0, limit);
    extra.push(...[...sizes.values()].slice(limit, limit * 2).filter((look) => look.token.fontSize).map((look) => ({ look, name: `${group}-${look.token.fontSize.replace(/px$/, '').replace(/\W/g, '-')}` })));
    if (!kept.length) return [];
    const step = (look) => ROLE_SIZES[group].indexOf(look.role.slice(group.length + 1));
    const bySize = [...kept].sort((a, b) => px(b) - px(a) || step(a) - step(b));
    const anchored = group === 'body' || group === 'code';
    const wanted = anchored ? step(kept[0]) - bySize.indexOf(kept[0]) : Math.min(...kept.map(step));
    const first = Math.max(0, Math.min(wanted, ROLE_SIZES[group].length - kept.length));
    return bySize.map((look, i) => ({ look, name: `${group}-${ROLE_SIZES[group][first + i]}` }));
  });
  const tokens = {};
  for (const { name, look } of [...named, ...extra].sort((a, b) => px(b.look) - px(a.look))) {
    let key = name;
    for (let i = 2; key in tokens; i++) key = `${name}-font-${i}`;
    tokens[key] = look.token;
  }
  return tokens;
}

/** clamp() and em sizes compute to long fractions; a tenth of a pixel is finer than anyone can see. */
function oneDecimal(size) {
  return size?.endsWith('px') ? `${trimNumber((Math.round(parseFloat(size) * 10) / 10).toString())}px` : size;
}

function buildSpacingTokens(result) {
  const base = normalizeDimension(result.spacing?.scaleType);
  const sorted = mostUsed(result.spacing?.commonValues ?? [], (entry: any) => entry?.px ?? entry, 8, undefined, 0.1).map(({ value }) => value);
  const names = ['xs', 'sm', 'md', 'lg', 'xl', 'xxl', 'xxxl', 'xxxxl'];
  const tokens: Record<string, any> = {};

  if (base) tokens.base = base;
  for (let i = 0; i < sorted.length; i++) {
    const name = names[i] ?? `space-${i + 1}`;
    if (tokens[name] !== sorted[i]) tokens[name] = sorted[i];
  }

  return tokens;
}

function buildRoundedTokens(result) {
  const radii = result.borderRadius?.values ?? [];
  const values = [...new Set(radii
    .map(entry => normalizeRadius(entry.value))
    .filter(Boolean))]
    .sort((a: any, b: any) => parseFloat(a) - parseFloat(b));

  const tokens: Record<string, any> = {};
  if (values.includes('0px')) tokens.none = '0px';

  const isShape = (value: string) => ['0px', '9999px', null].includes(normalizeRadius(value));
  const nonZero = mostUsed(radii, (entry: any) => uniformRadius(entry?.value), 4, isShape).map(({ value }) => value);
  const names = ['sm', 'md', 'lg', 'xl'];
  for (let i = 0; i < nonZero.length; i++) tokens[names[i]] = nonZero[i];
  if (values.includes('9999px')) tokens.full = '9999px';

  return tokens;
}

function buildComponentTokens(result, colorRoles, roundedTokens, typographyTokens) {
  const components: Record<string, any> = {};
  const token = (look, height, cleared = undefined) => controlToken(look, height, colorRoles, roundedTokens, typographyTokens, cleared);
  const add = (name: string, control) => {
    const base = token(control.look, control.height);
    if (!base) return;
    components[name] = base;
    for (const state of ['hover', 'active', 'focus']) {
      const changes = control.states?.[state];
      const changed = changes && token(changes, null, css(changes.backgroundColor) === 'transparent' ? '#00000000' : undefined);
      if (changed) components[`${name}-${state}`] = changed;
    }
  };
  const numbered = (name: string, i: number) => i ? `${name}-${i + 1}` : name;
  visibleButtons(result, colorRoles).slice(0, MAX_BUTTONS).forEach((button, i) => add(numbered('button-observed', i), button));

  list(result.components?.cards).forEach((card, i) => {
    add(numbered('card', i), { look: { ...card.states?.default, color: card.title?.color }, states: card.states });
    if (card.title) add(`${numbered('card', i)}-title`, { look: card.title });
    if (card.body) add(`${numbered('card', i)}-text`, { look: card.body });
  });
  list(result.components?.tabs).forEach((tab, i) => {
    add(numbered('tab', i), { look: tab.states?.default ?? {}, height: tab.box?.height, states: tab.states });
    if (tab.selected) add(`${numbered('tab', i)}-selected`, { look: tab.selected });
  });
  list(result.components?.accordions).forEach((row, i) => add(numbered('accordion-row', i), { look: row.states?.default ?? {}, states: row.states }));
  list(result.components?.iconButtons).forEach((button, i) => add(numbered('icon-button', i), { look: button.states?.default ?? {}, height: button.box?.height, states: button.states }));
  for (const nav of list(result.components?.navigation)) {
    if (!/^(header|sidebar|footer)$/.test(nav.region)) continue;
    add(nav.region, { look: { backgroundColor: nav.backgroundImage ? null : nav.backgroundColor, color: nav.states?.default?.color }, height: nav.region === 'header' ? nav.box?.height : null });
    list(nav.rows).slice(0, 6).forEach((row, i) => add(`${nav.region}-row-${i + 1}`, { look: { backgroundColor: row.backgroundColor }, height: row.height }));
    if (nav.states?.default) add(`${nav.region}-link`, { look: nav.states.default, states: nav.states });
    if (nav.current) add(`${nav.region}-link-current`, { look: nav.current });
  }

  allInputs(result.components?.inputs).forEach(({ name, input }) => add(name, { look: input.states?.default ?? input, height: input.box?.height, states: input.states }));
  visibleLinks(result).forEach((link, i) => add(numbered('link', i), { look: { color: link.color }, states: link.states }));
  visibleBadges(result).forEach((badge, i) => add(numbered('badge', i), { look: badge, states: badge.states }));

  return components;
}

function controlToken(look, height, colorRoles, roundedTokens, typographyTokens, cleared = undefined) {
  return compactObject({
    backgroundColor: componentColor(look.backgroundColor, colorRoles) ?? cleared,
    textColor: componentColor(look.color ?? look.textColor, colorRoles),
    typography: tokenReferenceForText(look, typographyTokens),
    rounded: tokenReferenceForRadius(look.borderRadius, roundedTokens) ?? normalizeRadius(look.borderRadius),
    padding: normalizePadding(look.padding),
    height: normalizeDimension(renderableHeight({ height })),
  });
}

const MAX_BUTTONS = 12;

function visibleLinks(result) {
  return list(result.components?.links).filter((link) => css(link.color) && css(link.color) !== 'transparent').slice(0, 6);
}

/** A badge whose text has the colour of its own fill is a dot or a hidden counter. */
function visibleBadges(result) {
  return list(result.components?.badges?.all)
    .filter((badge) => (solidFill(badge) || drawnBorder(badge.border)) && solidFill(badge) !== hexWithAlpha(badge.color))
    .slice(0, 6);
}

/** Buttons a reader can see and use, the ones filled with the primary colour first. */
function visibleButtons(result, colorRoles) {
  const rank = ({ look }) => {
    const fill = solidFill(look);
    return fill && fill === colorRoles.primary ? 0 : fill || look.backgroundImage ? 1 : 2;
  };
  return (Array.isArray(result.components?.buttons) ? result.components.buttons : [])
    .filter((button) => !button.disabled)
    .map((button) => ({ look: button.states?.default ?? button, height: button.box?.height ?? button.height, states: button.states, label: plainLabel(button.text) }))
    .filter(({ look }) => solidFill(look) || look.backgroundImage && css(look.backgroundImage) || drawnBorder(look.border))
    .sort((a, b) => rank(a) - rank(b));
}

function background(look) {
  return look.backgroundImage === 'image' ? 'a picture' : css(look.backgroundImage) || solidFill(look);
}

function solidFill(look) {
  const fill = hexWithAlpha(look.backgroundColor);
  return fill && !/^#.{6}00$/.test(fill) ? fill : null;
}

function drawnBorder(border) {
  return typeof border === 'string' && /(^| )(?!0(\.0+)?px)[\d.]+px/.test(border) && hasVisibleBorder(border);
}

function plainLabel(text) {
  const words = String(text ?? '').replace(/(?!(?<=\d)[.,](?=\d))[^\p{L}\p{M}\p{N} $€£%'’-]/gu, ' ').replace(/ +/g, ' ').trim();
  return [...words].slice(0, 30).join('').trim();
}

const CSS_WORD = /^(#[0-9a-f]{3,8}|[+-]?[\d.]+(e[+-]?\d+)?(px|r?em|%|deg|turn|m?s)?|none|inset|solid|dashed|dotted|double|groove|ridge|outset|transparent|in|oklab|oklch|srgb(-linear)?|lab|lch|hsl|hwb|display-p3|longer|shorter|hue|underline|overline|line-through|wavy|(repeating-)?(linear|radial|conic)-gradient|to|at|from|top|right|bottom|left|center|circle|ellipse|matrix|translate|scale|rotate|cubic-bezier|steps|(jump-)?(start|end)|linear|ease(-in)?(-out)?)?$/i;

/** The page controls these strings and an agent reads the file, so anything that is not plain CSS is left out. */
function css(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const text = String(value).replace(/\b[a-z]+\([^()]*\)/g, (call) => {
    const hex = hexWithAlpha(call);
    return hex ? hex.replace(/^#.{6}00$/, 'transparent') : isTransparentColor(call) ? 'transparent' : call;
  });
  return text.length <= 300 && text.split(/[\s,()/]+/).every((word) => CSS_WORD.test(word)) ? text : '';
}

/** Without the empty layers CSS frameworks put in every shadow. */
function shadow(value) {
  const text = css(value);
  return text && (text.split(/,\s*/).filter((layer) => !/^transparent\b|^none$|^0 0 #0000$/.test(layer)).join(', ') || 'none');
}

function describeState(name, changes) {
  if (!changes) return null;
  const parts = [
    ['background', css(changes.backgroundColor)],
    ['background image', css(changes.backgroundImage)],
    ['text', css(changes.color)],
    ['border', css(changes.border)],
    ['shadow', shadow(changes.boxShadow)],
    ['outline', /\bauto\b/.test(changes.outline ?? '') ? 'browser default' : css(changes.outline)],
    ['opacity', css(changes.opacity)],
    ['decoration', css(changes.textDecoration)],
    ['transform', css(changes.transform)],
    ['scale', css(changes.scale)],
    ['translate', css(changes.translate)],
  ].filter(([, value]) => value).map(([key, value]) => `${key} ${value}`);
  return parts.length ? `${name}: ${parts.join(', ')}` : null;
}

function radiusText(value) {
  return css(value).replace(/\S*e\+\d+px/gi, '9999px');
}

function list(value) {
  return (Array.isArray(value) ? value : []).filter((entry) => entry && typeof entry === 'object');
}

function textLook(look) {
  if (!look) return '';
  return [normalizeFontFamily(look.fontFamily), css(look.fontSize), css(look.fontWeight), css(look.color)].filter(Boolean).join(' ');
}

function mostUsedValue(list) {
  return css((Array.isArray(list) ? [...list] : []).sort((a, b) => (b.count ?? 0) - (a.count ?? 0))[0]?.value);
}

function statesText(states) {
  const text = ['hover', 'active', 'focus'].map((name) => describeState(name, states?.[name])).filter(Boolean).join('; ');
  return text ? `; ${text}` : '';
}

/** A disabled control is exempt from WCAG contrast. */
function gradedPairs(result): WcagPair[] {
  const isHex = (value) => /^#[0-9a-f]{6,8}$/i.test(value);
  return (Array.isArray(result.wcag) ? result.wcag : [])
    .filter((pair) => isHex(pair.fg) && isHex(pair.bg) && Number.isFinite(pair.ratio) && pair.state !== 'disabled');
}

function buildColorsSection(result, colorRoles, colors, evidence?: Record<string, SemanticEvidence>, pairs?: WcagPair[], ungraded = 0, themes: ThemeColors | null = null) {
  const lines = ['## Colors'];
  for (const [role, hex] of (Object.entries(colorRoles) as any[])) {
    const ev = evidence?.[role];
    const why = ev?.decision === 'elected'
      ? `Elected: ${ev.reason}${ev.tokens.length ? ` (${ev.tokens.filter((token) => /^--[\w-]{1,60}$/.test(token)).slice(0, 2).join(', ')})` : ''}.`
      : "Observed color token extracted from the site's palette, semantic CSS, or component styles.";
    lines.push(`- **${titleize(role)}** (${hex}): ${why}`);
  }
  const palette = new Map(list(result.colors?.palette).map((entry) => [toHex(entry.normalized || entry.color), entry]));
  for (const [key, hex] of Object.entries(colors) as [string, string][]) {
    if (key in colorRoles) continue;
    const entry = palette.get(hex);
    const tokens = (Array.isArray(entry?.tokens) ? entry.tokens : []).filter((token) => /^--[\w-]{1,60}$/.test(token)).slice(0, 2).join(', ');
    lines.push(`- **${titleize(key)}** (${hex}): ${entry ? `${count(Number(entry.count) || 0, 'use')}${entry.pageCount > 1 ? ` on ${Number(entry.pageCount)} pages` : ''}${tokens ? `, declared as ${tokens}` : ''}` : 'measured on a component'}.`);
  }
  for (const [name, group] of Object.entries(themes ?? {})) {
    lines.push(`- **${titleize(name)} theme**: ${Object.entries(group).map(([role, hex]) => `${role} ${hex}`).join(', ')}. Tokens under \`colors.${name}\`.`);
  }
  const refused = evidence?.primary?.decision === 'refused' ? evidence.primary : null;
  if (refused && !colorRoles.primary) {
    const candidates = refused.alternates.length ? ` Candidates: ${refused.alternates.map((a) => css(a.color)).filter(Boolean).join(', ')}.` : '';
    lines.push(`- **Primary**: not elected, ${refused.reason}.${candidates}`);
  }
  if (pairs?.length) {
    const low = pairs.filter((pair) => !passesAA(pair));
    const shown = low.slice(0, 5).map(({ fg, bg, ratio, state }) => `${fg.toUpperCase()} on ${bg.toUpperCase()} (${ratio}:1${/^(hover|focus|active)$/.test(state ?? '') ? ` on ${state}` : ''})`);
    lines.push(`- **Contrast**: ${pairs.length} text and background pairs measured, ${low.length ? `${low.length} below WCAG AA: ${shown.join(', ')}${low.length > 5 ? ' and more' : ''}` : 'all meet WCAG AA'}.${ungraded > 0 ? ` ${count(ungraded, 'more text')} on a picture or a wide gradient could not be graded.` : ''}`);
  }
  return lines.join('\n');
}

function buildTypographySection(result, typographyTokens) {
  const lines = ['## Typography'];
  const all = textStyles(result);
  for (const [name, token] of Object.entries(typographyTokens) as any[]) {
    const same = all.filter((look) => look.token.fontFamily === token.fontFamily && look.token.fontSize === token.fontSize);
    const weights = same.map((look) => look.token.fontWeight).filter((weight) => weight && weight !== token.fontWeight).map(humanWeight);
    const caps = (same.find((look) => look.token.fontWeight === token.fontWeight)?.caps ?? 0) > 0 ? 'uppercase' : null;
    const parts = [token.fontFamily, token.fontSize, humanWeight(token.fontWeight), caps].filter(Boolean);
    lines.push(`- **${titleize(name)}**: ${parts.join(', ')}${weights.length ? `; also ${[...new Set(weights)].join(', ')}` : ''}`);
  }
  const shown = new Set((Object.values(typographyTokens) as any[]).map((token) => `${token.fontFamily}|${token.fontSize}`));
  const left = new Set(all.map(({ token }) => `${token.fontFamily}|${token.fontSize}`).filter((key) => !shown.has(key))).size;
  if (left) lines.push(`- **Not listed**: ${left} more measured font and size combinations`);

  if (result.typography?.sources?.googleFonts?.length) {
    lines.push(`- **Font source**: Google Fonts (${result.typography.sources.googleFonts.map((font) => plainName(font, 40)).filter(Boolean).join(', ')})`);
  }

  const files = [...new Set((result.typography?.sources?.urls ?? []).map(fontFile).filter(Boolean))];
  if (files.length) lines.push(`- **Font URLs**: ${files.slice(0, 4).join(', ')}${files.length > 4 ? ` and ${files.length - 4} more` : ''}`);

  return lines.join('\n');
}

function fontFile(value) {
  if (!URL.canParse(value)) return null;
  const { protocol, origin, pathname, search, hostname } = new URL(value);
  if (!/^https?:$/.test(protocol)) return null;
  const file = `${origin}${pathname}${hostname === 'fonts.googleapis.com' ? search : ''}`;
  return file.length <= 300 ? file : null;
}

function buildLayoutSection(result, spacingTokens) {
  const scale = plainName(result.spacing?.scaleType, 30) ? `${plainName(result.spacing.scaleType, 30)} spacing scale` : null;
  const breakpoints = mostUsedBreakpoints(result.breakpoints, 6).map(px => `${px}px`);
  const lines = ['## Layout'];

  if (scale) {
    lines.push(`Observed spacing scale: ${scale}.`);
  }

  if (Object.keys(spacingTokens).length) {
    lines.push(`- **Spacing tokens**: ${(Object.entries(spacingTokens) as any[]).map(([name, value]) => `${name} ${value}`).join(', ')}`);
  }

  if (breakpoints.length) {
    lines.push(`- **Responsive breakpoints**: ${breakpoints.join(', ')}`);
  }

  return lines.join('\n');
}

function buildElevationSection(result) {
  const shadows = result.shadows ?? [];
  const lines = ['## Elevation & Depth'];
  lines.push(`Observed box-shadow styles: ${[...new Set(shadows.map(s => shadow(s.shadow)).filter((s) => s && s !== 'none'))].slice(0, 3).join('; ')}`);
  return lines.join('\n');
}

function buildShapesSection(roundedTokens) {
  const lines = ['## Shapes'];
  const rounded = (Object.entries(roundedTokens) as any[]).map(([name, value]) => `${name} ${value}`).join(', ');
  lines.push(`Observed rounded-corner tokens: ${rounded}.`);
  return lines.join('\n');
}

function milliseconds(value) {
  const [, amount, unit] = /^([\d.]+)(ms|s)$/.exec(value ?? '') ?? [];
  return amount ? `${Math.round(parseFloat(amount) * (unit === 's' ? 1000 : 1))}ms` : null;
}

/** How the page's own buttons and links change, or the most common transition when they have none. */
function stateChange(result) {
  const contexts = result.motion?.contexts ?? {};
  const own = [contexts.button, contexts.link].find((context) => milliseconds(context?.durations?.[0]));
  return own
    ? { duration: milliseconds(own.durations[0]), easing: css(own.easing) }
    : { duration: milliseconds(mostUsedValue(result.motion?.durations)), easing: mostUsedValue(result.motion?.easings) };
}

function buildMotionTokens(result) {
  const { duration, easing } = stateChange(result);
  return duration ? { 'state-change': compactObject({ duration, timingFunction: easing }) } : null;
}

function buildMotionSection(result) {
  const { duration, easing } = stateChange(result);
  if (!duration) return null;
  const lines = ['## Motion', `- **State change**: ${duration}${easing ? ` ${easing}` : ''}`];
  const all = list(result.motion?.durations).map(({ value }) => milliseconds(value)).filter(Boolean);
  if (all.length > 1) lines.push(`- **Durations on the page**: ${[...new Set(all)].sort((a, b) => parseInt(a) - parseInt(b)).slice(0, 6).join(', ')}`);
  lines.push('- **Reduced motion**: not measured. Honor `prefers-reduced-motion` in what you build.');
  return lines.join('\n');
}

/** Only what can be counted. What the voice means is for a reader to judge. */
function buildVoiceSection(result, colorRoles) {
  const lines = [];
  const labels: string[] = [...new Set<string>(visibleButtons(result, colorRoles).map(({ label }) => label).filter(Boolean))];
  const cased = labels.map((label) => label.split(' ').slice(1).filter((word) => /^\p{L}{4,}/u.test(word))).filter((words) => words.length);
  const title = cased.filter((words) => words.every((word) => /^\p{Lu}/u.test(word))).length;
  const sentence = cased.filter((words) => words.every((word) => /^\p{Ll}/u.test(word))).length;
  if (cased.length > 2 && Math.max(title, sentence) * 4 >= cased.length * 3) {
    lines.push(`- **Capitalization**: ${title > sentence ? 'title' : 'sentence'} case, in ${Math.max(title, sentence)} of ${cased.length} button labels of several words`);
  }
  if (labels.length > 1) lines.push(`- **Button and action labels**: ${labels.slice(0, 6).map((label) => `"${label}"`).join(', ')}`);
  const { structural, lexical } = result.voice?.metrics ?? {};
  if (structural && !structural.lowSample && Number.isFinite(structural.meanSentenceLength)) {
    const { first, second } = lexical?.personPronounRatio ?? {};
    const reader = second > 0.01 && second > 2 * first ? ', speaking to the reader as "you"' : first > 0.01 && first > 2 * second ? ', speaking as "we"' : '';
    lines.push(`- **Sentences**: ${Math.round(structural.meanSentenceLength)} words on average over ${structural.wordCount} words${reader}${structural.exclamationRatio === 0 ? ', no exclamation marks' : ''}`);
  }
  return lines.length ? ['## Voice & Content Strategy', ...lines].join('\n') : null;
}

function buildComponentsSection(result, colorRoles) {
  const lines = ['## Components'];

  const visible = visibleButtons(result, colorRoles);
  const buttons = visible.slice(0, MAX_BUTTONS);
  const plain = firstButton(result.components?.buttons);
  if (!buttons.length && plain) buttons.push({ look: plain, height: plain.box?.height, states: plain.states, label: '' });
  buttons.forEach(({ look, height, states, label }, i) => {
    const parts = [
      ['radius', radiusText(look.borderRadius)],
      ['background', css(look.backgroundImage) || solidFill(look)],
      ['text', css(look.color ?? look.textColor)],
      ['padding', css(look.padding)],
      ['font size', oneDecimal(normalizeDimension(look.fontSize))],
      ['weight', normalizeFontWeight(look.fontWeight)],
      ['height', renderableHeight({ height }) && `${renderableHeight({ height })}px`],
      ['border', drawnBorder(look.border) && css(look.border)],
      ['shadow', shadow(look.boxShadow).replace(/^none$/, '')],
    ].filter(([, value]) => value).map(([key, value]) => `${key} ${value}`);
    if (!parts.length) return;
    const name = i ? `Button ${i + 1}` : 'Buttons';
    lines.push(`- **${name}**: Observed sample${label ? ` "${label}"` : ''} with ${parts.join(', ')}${statesText(states)}`);
  });

  if (visible.length > MAX_BUTTONS) lines.push(`- **More buttons**: ${visible.length - MAX_BUTTONS} more measured button styles are not listed`);

  allInputs(result.components?.inputs).forEach(({ name, kind, input }) => {
    const inp = input.states?.default ?? input;
    const parts = [];
    if (drawnBorder(inp.border) && css(inp.border)) parts.push(`${inp.border.split(' ').slice(0, 2).join(' ')} border`);
    if (css(inp.borderRadius)) parts.push(`${css(inp.borderRadius)} radius`);
    if (!/^(none)?$/.test(shadow(inp.boxShadow))) parts.push(`shadow ${shadow(inp.boxShadow)}`);
    if (renderableHeight(input.box)) parts.push(`${renderableHeight(input.box)}px height`);
    if (parts.length && kind === 'input-observed' && Array.isArray(input.types) && input.types.length > 1) parts.push(`types ${input.types.filter((type) => /^[a-z-]{1,20}$/.test(type)).join(', ')}`);
    if (parts.length) {
      lines.push(`- **${name === 'input-observed' ? 'Inputs' : titleize(name.replace('-observed', ''))}**: Observed sample with ${parts.join(', ')}${statesText(input.states)}`);
    }
  });

  visibleLinks(result).forEach((link, i) => {
    const fills = ['hover', 'active', 'focus'].some((state) => solidFill(link.states?.[state] ?? {}));
    lines.push(`- **${i ? `Link ${i + 1}` : 'Link'}**: text ${css(link.color)}${fills ? ', fill at rest not measured' : ''}${statesText(link.states)}`);
  });

  visibleBadges(result).forEach((badge, i) => {
    const parts = [
      ['radius', radiusText(badge.borderRadius)],
      ['background', solidFill(badge)],
      ['text', css(badge.color)],
      ['padding', css(badge.padding)],
      ['font size', oneDecimal(normalizeDimension(badge.fontSize))],
      ['weight', normalizeFontWeight(badge.fontWeight)],
      ['border', drawnBorder(badge.border) && css(badge.border)],
    ].filter(([, value]) => value).map(([key, value]) => `${key} ${value}`);
    lines.push(`- **${i ? `Badge ${i + 1}` : 'Badge'}**: ${parts.join(', ')}${statesText(badge.states)}`);
  });

  for (const nav of list(result.components?.navigation)) {
    const parts = [
      ['height', nav.region !== 'footer' && Number.isFinite(nav.box?.height) && nav.box.height < 300 && `${nav.box.height}px`],
      ['width', nav.region === 'sidebar' && Number.isFinite(nav.box?.width) && `${nav.box.width}px`],
      ['background', background(nav)],
      ['rows from the top', list(nav.rows).slice(0, 6).map((row) => solidFill(row) && Number.isFinite(row.height) && `${solidFill(row)} ${row.height}px`).filter(Boolean).join(' then ')],
      ['border', css(nav.border)],
      ['shadow', shadow(nav.boxShadow).replace(/^none$/, '')],
      ['position', /^(sticky|fixed)$/.test(nav.position) && nav.position],
      ['backdrop', nav.blur === true && 'blurred'],
      ['links', textLook(nav.states?.default)],
      ['link padding', css(nav.states?.default?.padding).replace(/^0px$/, '')],
      ['smallest gap', css(nav.gap)],
      ['current page', nav.current && [textLook(nav.current), solidFill(nav.current) && `on ${solidFill(nav.current)}`, css(nav.current.border) && `line ${css(nav.current.border)}`].filter(Boolean).join(' ')],
    ].filter(([, value]) => value).map(([key, value]) => `${key} ${value}`);
    const name = { header: 'Header', sidebar: 'Side navigation', footer: 'Footer' }[nav.region as string];
    if (name && parts.length) lines.push(`- **${name}**: ${parts.join(', ')}${statesText(nav.states)}`);
  }

  list(result.components?.cards).forEach((card, i) => {
    const look = card.states?.default ?? {};
    const parts = [
      ['radius', radiusText(look.borderRadius)],
      ['background', background(look)],
      ['border', drawnBorder(look.border) && css(look.border)],
      ['shadow', shadow(look.boxShadow).replace(/^none$/, '')],
      ['padding', css(look.padding)],
      ['title', textLook(card.title)],
      ['text', textLook(card.body)],
      ['columns', card.columns > 1 && String(card.columns)],
      ['gap', css(card.gap)],
    ].filter(([, value]) => value).map(([key, value]) => `${key} ${value}`);
    const label = plainLabel(card.text);
    if (parts.length) lines.push(`- **${i ? `Card ${i + 1}` : 'Card'}**: ${card.count} on the page${label ? `, such as "${label}"` : ''}, with ${parts.join(', ')}${card.isLink ? ', the whole card is a link' : ''}${statesText(card.states)}`);
  });

  lines.push(...sectionLines(list(result.components?.sections)));
  const control = (name: string, box: string, entry, more: [string, unknown][]) => {
    const look = entry.states?.default ?? {};
    const parts = [
      [box, Number.isFinite(entry.box?.height) && (box === 'size' ? `${entry.box.width}x${entry.box.height}px` : `${entry.box.height}px`)],
      ['background', solidFill(look)],
      ['radius', radiusText(look.borderRadius).replace(/^0px$/, '')],
      ['border', drawnBorder(look.border) && css(look.border)],
      ...more,
    ].filter(([, value]) => value).map(([key, value]) => `${key} ${value}`);
    if (parts.length) lines.push(`- **${name}**: ${parts.join(', ')}${statesText(entry.states)}`);
  };
  list(result.components?.tabs).forEach((tab, i) => control(i ? `Tabs ${i + 1}` : 'Tabs', 'height', tab, [
    ['text', textLook(tab.states?.default)],
    ['gap', css(tab.gap)],
    ['bar', solidFill(tab)],
    ['selected', tab.selected && [textLook(tab.selected), solidFill(tab.selected) && `on ${solidFill(tab.selected)}`, css(tab.selected.borderBottom) && `line ${css(tab.selected.borderBottom)}`, drawnBorder(tab.selected.border) && `border ${css(tab.selected.border)}`].filter(Boolean).join(' ')],
  ]));
  list(result.components?.accordions).forEach((row, i) => control(i ? `Accordion row ${i + 1}` : 'Accordion row', 'height', row, [['text', textLook(row.states?.default)], ['line between rows', css(row.border)]]));
  list(result.components?.iconButtons).forEach((button, i) => control(i ? `Icon button ${i + 1}` : 'Icon button', 'size', button, [['icon', Number.isFinite(button.icon?.width) && `${button.icon.width}px`], ['icon color', css(button.states?.default?.color)]]));

  return lines.length > 1 ? lines.join('\n') : null;
}

/** The hero by itself, and what the other sections have in common. */
function sectionLines(sections): string[] {
  const usual = (values: number[]) => {
    const counts = new Map<number, number>();
    for (const v of values) if (Number.isFinite(v) && v > 0) counts.set(v, (counts.get(v) ?? 0) + 1);
    return [...counts].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  const facts = (parts: [string, unknown][]) => parts.filter(([, value]) => value).map(([key, value]) => `${key} ${value}`).join(', ');
  const px = (value) => Number.isFinite(value) && value > 0 && `${value}px`;
  const hero = sections.find((s) => s.hero), rest = sections.filter((s) => s !== hero);
  const fills = [...new Set(rest.map((s) => background(s)).filter(Boolean))].slice(0, 5);
  const widest = Math.max(0, ...rest.map((s) => s.content?.width).filter((w, i) => Number.isFinite(w) && w < rest[i].box?.width * 0.95));
  const lines = [
    hero && `- **Hero section**: ${facts([['height', px(hero.box?.height)], ['background', background(hero)], ['heading', textLook(hero.heading)], ['space above the content', px(hero.space?.top)], ['below', px(hero.space?.bottom)]])}`,
    rest.length > 1 && `- **Page sections**: ${rest.length}${hero ? ' after the hero' : ''}, ${facts([['backgrounds', fills.join(', ')], ['usual space above the content', px(usual(rest.map((s) => s.space?.top)))], ['below', px(usual(rest.map((s) => s.space?.bottom)))], ['widest content', px(widest)]])}`,
  ];
  return lines.filter(Boolean);
}

/** Each rule states the measurement it rests on, and is left out when the page does not support it. */
function buildRulesSection(result, colorRoles) {
  const rules = [];
  const buttons = visibleButtons(result, colorRoles);
  const main = buttons.filter(({ look }) => colorRoles.primary && !look.backgroundImage && solidFill(look) === colorRoles.primary);
  const names = [...new Set(main.map(({ label }) => label).filter(Boolean))].slice(0, 3).map((label) => `"${label}"`).join(', ');
  if (main.length && main.length < buttons.length) {
    rules.push(`- Do: keep ${colorRoles.primary} for the main buttons. ${main.length} of ${buttons.length} measured button styles are filled with it${names ? `: ${names}` : ''}.`);
  }
  const radii = new Set(buttons.map(({ look }) => radiusText(look.borderRadius)));
  if (buttons.length > 2 && radii.size === 1 && [...radii][0]) {
    rules.push(`- Do: use one button radius, ${[...radii][0]}. All ${buttons.length} measured button styles have it.`);
  }
  for (const { fg, bg, ratio } of gradedPairs(result).filter((pair) => !pair.state && pair.count !== 1 && pair.large === false && !passesAA(pair)).slice(0, 2)) {
    rules.push(`- Don't: copy ${fg.toUpperCase()} on ${bg.toUpperCase()} for small text. The site uses it, but ${ratio}:1 is below the 4.5:1 of WCAG AA.`);
  }
  return rules.length ? ["## Do's and Don'ts", ...rules].join('\n') : null;
}

function toYaml(value, indent = 0) {
  const pad = '  '.repeat(indent);
  let yaml = '';

  for (const [key, child] of (Object.entries(value) as any[])) {
    if (child == null) continue;
    if (typeof child === 'object' && !Array.isArray(child)) {
      if (!Object.keys(child).length) continue;
      yaml += `${pad}${yamlKey(key)}:\n${toYaml(child, indent + 1)}`;
    } else {
      yaml += `${pad}${yamlKey(key)}: ${yamlScalar(child)}\n`;
    }
  }

  return yaml;
}

function yamlKey(key) {
  return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(key) ? key : JSON.stringify(key);
}

function yamlScalar(value) {
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return JSON.stringify(String(value));
}

function typographyTokenName(style) {
  const contexts = style.contexts ?? (style.context ? [style.context] : []);
  const normalized = contexts.map(c => String(c).toLowerCase());

  if (normalized.some(c => c === 'display' || /^h1$/.test(c) || c === 'heading-1')) return 'headline-display';
  if (normalized.some(c => /^h2$/.test(c) || c === 'heading-2')) return 'headline-lg';
  if (normalized.some(c => /^h3$/.test(c) || c === 'heading-3')) return 'headline-md';
  if (normalized.some(c => /^h[4-6]$/.test(c) || /^heading-[4-6]$/.test(c))) return 'headline-sm';
  if (normalized.some(c => c === 'button' || c === 'ui')) return 'label-lg';
  if (normalized.some(c => c === 'a' || c === 'link')) return 'label-md';
  if (normalized.some(c => c === 'caption')) return 'body-sm';
  return 'body-md';
}

function sanitizeTokenName(name) {
  return String(name)
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || 'token';
}

function normalizeFontFamily(value) {
  if (!value) return null;
  return plainName(value, 40) || null;
}

function normalizeFontFeature(value) {
  if (!value) return null;
  const raw = String(value).trim();
  return raw && raw !== 'normal' ? raw : null;
}

function normalizeFontWeight(value) {
  if (value == null) return null;
  const parsed = parseInt(value, 10);
  return Number.isNaN(parsed) ? null : parsed;
}

function normalizeLineHeight(value, size) {
  if (value == null) return null;
  const raw = String(value).trim();
  const dimension = normalizeDimension(raw);
  if (dimension) {
    const inPx = (length) => parseFloat(length) * (length.endsWith('rem') ? 16 : 1);
    const font = normalizeDimension(size);
    if (dimension.endsWith('px') || dimension.endsWith('rem')) return font && !/\dem$/.test(font) && inPx(font) > 0 ? Math.round((inPx(dimension) / inPx(font)) * 100) / 100 : dimension;
    return parseFloat(dimension);
  }
  const parsed = parseFloat(raw);
  return Number.isNaN(parsed) ? null : parsed;
}

function normalizeDimension(value) {
  if (value == null) return null;
  if (typeof value === 'number') return `${value}px`;

  const clean = String(value).split('(')[0].trim();
  const match = clean.match(/^(-?(?:\d+(?:\.\d+)?|\.\d+))(px|em|rem)$/i);
  if (!match) return null;
  return `${trimNumber(match[1])}${match[2].toLowerCase()}`;
}

function normalizeRadius(value) {
  if (value == null) return null;
  const raw = String(value).trim();
  if (raw === '50%' || raw === '100%' || /^[\d.e+]+px$/i.test(raw) && parseFloat(raw) >= 1000) return '9999px';
  return normalizeDimension(raw);
}

function normalizePadding(value) {
  if (value == null) return null;
  const parts = String(value).trim().split(/\s+/).map(normalizeDimension);
  if (parts.some(part => !part)) return null;
  return parts.join(' ');
}

function tokenReferenceForColor(raw, colorRoles) {
  const hex = toHex(raw);
  if (!hex) return null;
  const match = (Object.entries(colorRoles) as any[]).find(([, value]) => value.toLowerCase() === hex.toLowerCase());
  return match ? `{colors.${match[0]}}` : null;
}

function hexWithAlpha(raw) {
  const hex = toHex(raw);
  const alpha = Math.round((parseCssColor(String(raw))?.a ?? 1) * 255);
  return hex && alpha < 255 ? `${hex}${alpha.toString(16).padStart(2, '0').toUpperCase()}` : hex;
}

/** A see-through colour is written with its alpha, never as the solid token it is mixed from. */
function componentColor(raw, colorRoles) {
  const hex = hexWithAlpha(raw);
  return hex?.length === 9 ? hex : tokenReferenceForColor(raw, colorRoles) ?? hex;
}

function tokenReferenceForRadius(raw, roundedTokens) {
  const radius = normalizeRadius(raw);
  if (!radius) return null;
  const match = (Object.entries(roundedTokens) as any[]).find(([, value]) => value === radius);
  return match ? `{rounded.${match[0]}}` : null;
}

function tokenReferenceForText(look, typographyTokens) {
  const family = normalizeFontFamily(look.fontFamily);
  const size = oneDecimal(normalizeDimension(look.fontSize));
  const weight = normalizeFontWeight(look.fontWeight);
  if (!size || !family) return null;
  const match = (Object.entries(typographyTokens) as any[]).find(([, token]) => token.fontSize === size && token.fontWeight === weight && token.fontFamily === family);
  return match ? `{typography.${match[0]}}` : null;
}

function hasKeys(object) {
  return Boolean(object && Object.keys(object).length);
}

function hasLayoutEvidence(result, spacingTokens) {
  return hasKeys(spacingTokens) || (result.breakpoints ?? []).some(bp => bp.px);
}

function hasElevationEvidence(result) {
  return result.shadows?.length > 0;
}

function firstButton(buttons) {
  if (!Array.isArray(buttons)) return null;
  const normalized = buttons.filter((button) => !button.disabled).map(button => ({ ...(button.states?.default ?? button), box: button.box }));
  return normalized.find(button => button.backgroundColor && !isTransparentColor(button.backgroundColor))
  ?? normalized.find(button =>
    positiveDimension(button.borderRadius) ||
    meaningfulPadding(button.padding) ||
    hasVisibleBorder(button.border)
  ) ?? normalized.find(button =>
    button.backgroundColor ||
    button.color ||
    button.textColor ||
    button.padding ||
    button.borderRadius ||
    hasVisibleBorder(button.border)
  ) ?? null;
}

/** Every kind of field once. The same look and height measured under two types is one entry with the states of both. */
function allInputs(inputs): { name: string; kind: string; input: any }[] {
  const seen = new Map<string, { kind: string; input: any }>();
  for (const [group, entries] of Object.entries(Array.isArray(inputs) ? { text: inputs } : inputs ?? {})) {
    const kind = /^(select|checkbox|radio)$/.test(group) ? group : 'input-observed';
    for (const input of list([entries].flat()).filter((entry) => !entry.disabled)) {
      const key = JSON.stringify([kind, input.box?.height, input.states?.default ?? input]);
      const same = seen.get(key);
      if (same) same.input = { ...input, ...same.input, types: [...new Set([same.input.types ?? [], input.types ?? []].flat())], states: { ...input.states, ...compactObject(same.input.states ?? {}) } };
      else seen.set(key, { kind, input });
    }
  }
  const used: Record<string, number> = {};
  return [...seen.values()].slice(0, 8).map(({ kind, input }) => {
    used[kind] = (used[kind] ?? 0) + 1;
    return { kind, input, name: used[kind] > 1 ? `${kind}-${used[kind]}` : kind };
  });
}

function compactObject(object) {
  const entries = (Object.entries(object) as any[]).filter(([, value]) => value != null && value !== '');
  return entries.length ? Object.fromEntries(entries) : null;
}

function isTransparentColor(value) {
  if (!value) return true;
  const raw = String(value).trim().toLowerCase();
  if (raw === 'transparent') return true;

  const hexAlpha = raw.match(/^#(?:[0-9a-f]{4}|[0-9a-f]{8})$/i);
  if (hexAlpha) {
    const alpha = raw.length === 5 ? raw[4] + raw[4] : raw.slice(7, 9);
    return alpha === '00';
  }

  const functional = raw.match(/^rgba?\((.*)\)$/);
  if (!functional) return false;

  const body = functional[1].trim();
  const slashParts = body.split('/');
  if (slashParts.length === 2) return isZeroAlpha(slashParts[1]);

  const commaParts = body.split(',');
  return commaParts.length === 4 && isZeroAlpha(commaParts[3]);
}

function isZeroAlpha(value) {
  const raw = String(value).trim();
  const parsed = parseFloat(raw);
  return !Number.isNaN(parsed) && parsed === 0;
}

function hasVisibleBorder(value) {
  if (!value) return false;
  const raw = String(value).trim().toLowerCase();
  return raw !== 'none' && !raw.includes(' none ') && !raw.startsWith('0px none');
}

function meaningfulPadding(value) {
  if (!value) return false;
  return String(value).split(/\s+/).some(part => positiveDimension(part));
}

function positiveDimension(value) {
  if (!value) return false;
  const match = String(value).match(/^((?:\d+(?:\.\d+)?|\.\d+))px$/);
  return Boolean(match && parseFloat(match[1]) > 0);
}

function toHex(raw) {
  if (raw == null) return null;
  if (isTransparentColor(raw)) return null;
  const parsed = convertColor(String(raw));
  return parsed ? normalizeHex(parsed.hex) : null;
}

function normalizeHex(hex) {
  return hex.toUpperCase();
}

function trimNumber(value) {
  return String(parseFloat(value));
}

function titleize(s) {
  return String(s)
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

function humanWeight(w) {
  if (!w) return '';
  const n = parseInt(w, 10);
  if (n <= 300) return 'light';
  if (n <= 400) return 'regular';
  if (n <= 500) return 'medium';
  if (n <= 600) return 'semi-bold';
  if (n <= 700) return 'bold';
  return 'extra-bold';
}

import { convertColor, deltaE2000 } from './colors.js';
import type { BrandingResult } from './types.js';

export type TokenKind = 'color' | 'radius' | 'fontSize' | 'dimension';

export interface DesignToken {
  name: string;
  kind: TokenKind;
  /** Lowercase hex for a colour, pixels for a dimension. A `dimension` is one whose name says neither radius nor font size. */
  value: string | number;
  source: string;
  /** The document itself types it `fontSize`, so its name decides nothing. */
  typed?: true;
}

export type ConformanceCategory = 'color' | 'radius' | 'fontSize';

export interface OffTokenValue {
  category: ConformanceCategory;
  value: string;
  count: number;
  nearest: { name: string; value: string } | null;
  /** ΔE2000 for colours, pixels for dimensions; null when no token is close enough to suggest. */
  distance: number | null;
}

export interface CategoryConformance {
  checked: number;
  offToken: number;
  /** Tokens of this kind in the file; 0 means nothing to match against. */
  tokens: number;
}

export interface ConformanceReport {
  checkedAt: string;
  url: string;
  commit: string | null;
  tokenSources: string[];
  tokens: Record<TokenKind, number>;
  categories: Record<ConformanceCategory, CategoryConformance>;
  offToken: OffTokenValue[];
}

/** A rendered colour within this ΔE2000 of a token counts as that token. */
export const COLOR_MATCH_DELTA_E = 2.3;
/** Past these a token is another colour or another step of the scale, so naming it would be bad advice. */
const SUGGEST_DELTA_E = 15;
const SUGGEST_PX = 2;
const SUGGEST_SHARE = 0.2;
const PILL_PX = 999;
const PILL_NAME = /(^|[.\-_])(full|pill)$/i;
const ALIAS_DEPTH = 16;
const ROOT_FONT_PX = 16;

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
type JsonObject = { [k: string]: Json };

function isObject(v: Json | undefined): v is JsonObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function parseDimensionPx(value: Json | undefined): number | null {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const m = value.trim().match(/^(-?\d+(?:\.\d+)?)(px|rem)?$/);
    if (!m) return null;
    return m[2] === 'rem' ? Number(m[1]) * ROOT_FONT_PX : Number(m[1]);
  }
  if (isObject(value) && typeof value.value === 'number') {
    return value.unit === 'rem' ? value.value * ROOT_FONT_PX : value.value;
  }
  return null;
}

const PERCENT_SPACES = ['hsl', 'hwb'];
const PLAIN_SPACES = ['lab', 'lch', 'oklab', 'oklch'];

function cssColor(space: Json | undefined, components: Json | undefined): string | null {
  if (typeof space !== 'string' || ['srgb', 'rgb'].includes(space) || !Array.isArray(components) || components.length < 3) return null;
  const [a, b, c] = components;
  if (PERCENT_SPACES.includes(space)) return `${space}(${a} ${b === 'none' ? b : `${b}%`} ${c === 'none' ? c : `${c}%`})`;
  return PLAIN_SPACES.includes(space) ? `${space}(${a} ${b} ${c})` : `color(${space} ${a} ${b} ${c})`;
}

function parseColorHex(value: Json | undefined): string | null {
  if (typeof value === 'string') return convertColor(value)?.hex ?? null;
  if (!isObject(value)) return null;
  if (typeof value.hex === 'string') return convertColor(value.hex)?.hex ?? null;
  const c = value.components;
  const css = cssColor(typeof value.colorSpace === 'string' ? value.colorSpace.toLowerCase() : value.colorSpace, c);
  if (css) return convertColor(css)?.hex ?? null;
  if (Array.isArray(c) && c.length >= 3 && c.slice(0, 3).every((n) => typeof n === 'number')) {
    const to255 = (n: Json) => Math.round(Math.min(1, Math.max(0, n as number)) * 255);
    return convertColor(`rgb(${to255(c[0])}, ${to255(c[1])}, ${to255(c[2])})`)?.hex ?? null;
  }
  return null;
}

interface RawToken { path: string; type: string | null; value: Json }

const RADIUS_NAME = /radius|rounded|corner/i;
const FONT_SIZE_NAME = /font|text|type|heading|body|caption|display/i;

/** A dimension token's kind comes from its name: a radius is never a font size, whatever its pixels.
 * A kind with no named tokens falls back to the unnamed dimensions, so `shape.md` still answers for radii. */
export function dimensionKind(path: string): TokenKind {
  if (RADIUS_NAME.test(path)) return 'radius';
  if (FONT_SIZE_NAME.test(path)) return 'fontSize';
  return 'dimension';
}

function collectTokens(node: JsonObject, path: string[], inheritedType: string | null, out: RawToken[]): void {
  const type = typeof node.$type === 'string' ? node.$type : inheritedType;
  if ('$value' in node) {
    out.push({ path: path.join('.'), type, value: node.$value });
    return;
  }
  for (const [key, child] of Object.entries(node)) {
    if (key.startsWith('$') || !isObject(child)) continue;
    collectTokens(child, [...path, key], type, out);
  }
}

function resolveAlias(value: Json, byPath: Map<string, RawToken>, depth = 0): { value: Json; type: string | null } {
  if (typeof value !== 'string' || !/^\{.+\}$/.test(value) || depth > ALIAS_DEPTH) return { value, type: null };
  const target = byPath.get(value.slice(1, -1));
  if (!target) return { value, type: null };
  const inner = resolveAlias(target.value, byPath, depth + 1);
  return { value: inner.value, type: inner.type ?? target.type };
}

/**
 * Flatten a DTCG document into colour and dimension tokens. Groups pass their
 * `$type` down, `{group.token}` aliases resolve through the whole file, and a
 * typography composite contributes its `fontSize`. Anything else is skipped.
 */
export function readTokenDocument(doc: Json, source: string, others: readonly Json[] = [], onUnreadable: (name: string) => void = () => {}): DesignToken[] {
  if (!isObject(doc)) return [];
  const raw: RawToken[] = [];
  collectTokens(doc, [], null, raw);
  const borrowed: RawToken[] = [];
  for (const other of others) if (isObject(other)) collectTokens(other, [], null, borrowed);
  const byPath = new Map([...borrowed, ...raw].map((t) => [t.path, t]));
  const tokens: DesignToken[] = [];
  for (const t of raw) {
    const resolved = resolveAlias(t.value, byPath);
    const type = t.type ?? resolved.type;
    if (type === 'typography' && isObject(resolved.value)) {
      const px = parseDimensionPx(resolveAlias(resolved.value.fontSize, byPath).value);
      if (px !== null) tokens.push({ name: `${t.path}.fontSize`, kind: 'fontSize', value: px, source });
      continue;
    }
    if (type === 'color') {
      const hex = parseColorHex(resolved.value);
      if (hex) tokens.push({ name: t.path, kind: 'color', value: hex, source });
      else onUnreadable(t.path);
    } else if (type === 'dimension' || type === 'fontSize') {
      const px = parseDimensionPx(resolved.value);
      if (px !== null) tokens.push({ name: t.path, kind: type === 'fontSize' ? 'fontSize' : dimensionKind(t.path), value: px, source, ...(type === 'fontSize' && { typed: true as const }) });
    }
  }
  return tokens;
}

export function parseTokenFile(text: string, source: string, onUnreadable?: (name: string) => void): DesignToken[] {
  let doc: Json;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error(`${source}: not valid JSON`);
  }
  const unreadable: string[] = [];
  const tokens = readTokenDocument(doc, source, [], (name) => { unreadable.push(name); onUnreadable?.(name); });
  if (tokens.length === 0 && unreadable.length > 0) throw new Error(`${source}: no token could be read, unknown colour form or colour space: ${unreadable.slice(0, 5).join(', ')}`);
  if (tokens.length === 0) throw new Error(`${source}: no colour or dimension tokens found`);
  return tokens;
}

function pxOf(size: string | undefined): number | null {
  const m = String(size ?? '').match(/(-?\d+(?:\.\d+)?)\s*px/);
  return m ? Number(m[1]) : null;
}

interface Rendered { value: string; count: number }

function renderedColors(result: BrandingResult): Rendered[] {
  const rows = result.colors?.detected?.length ? result.colors.detected : (result.colors?.palette ?? []);
  const byHex = new Map<string, number>();
  for (const r of rows) {
    const hex = convertColor(r.normalized ?? r.color)?.hex;
    if (hex) byHex.set(hex, (byHex.get(hex) ?? 0) + (r.count ?? 1));
  }
  return [...byHex].map(([value, count]) => ({ value, count }));
}

function renderedRadii(result: BrandingResult): Rendered[] {
  return (result.borderRadius?.values ?? [])
    .filter((v) => pxOf(v.value) !== null)
    .map((v) => ({ value: `${pxOf(v.value)}px`, count: v.count ?? 1 }));
}

function renderedFontSizes(result: BrandingResult): Rendered[] {
  const bySize = new Map<string, number>();
  for (const s of result.typography?.styles ?? []) {
    const px = pxOf(s.size);
    if (px !== null) bySize.set(`${px}px`, (bySize.get(`${px}px`) ?? 0) + (s.count ?? 1));
  }
  return [...bySize].map(([value, count]) => ({ value, count }));
}

function nearestColor(hex: string, tokens: DesignToken[]) {
  let best: { token: DesignToken; distance: number } | null = null;
  for (const t of tokens) {
    const d = deltaE2000(hex, String(t.value));
    if (!best || d < best.distance) best = { token: t, distance: d };
  }
  return best;
}

function nearestDimension(px: number, tokens: DesignToken[]) {
  let best: { token: DesignToken; distance: number } | null = null;
  for (const t of tokens) {
    const d = Math.abs(px - Number(t.value));
    if (!best || d < best.distance) best = { token: t, distance: d };
  }
  return best;
}

const closeEnough = (px: number, near: { token: DesignToken; distance: number }) =>
  near.distance <= Math.max(SUGGEST_PX, SUGGEST_SHARE * Math.max(px, Number(near.token.value)));

/** A dimension not declared as a radius can be a page width or a breakpoint, so it needs both the name and the usual 9999px. */
const isPillToken = (t: DesignToken) => (t.kind === 'radius'
  ? PILL_NAME.test(t.name) || Number(t.value) >= PILL_PX
  : PILL_NAME.test(t.name) && Number(t.value) >= 9999);

function nearestRadius(px: number, tokens: DesignToken[]) {
  const exact = tokens.find((t) => t.value === px);
  if (exact) return { token: exact, distance: 0 };
  const pills = tokens.filter(isPillToken);
  if (px >= PILL_PX) return pills.length ? { token: pills[0], distance: 0 } : null;
  return nearestDimension(px, tokens.filter((t) => !pills.includes(t)));
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

export interface ConformanceOptions {
  colorDeltaE?: number;
  checkedAt?: string;
  commit?: string | null;
}

/**
 * Every rendered colour, radius and font size against the token set. A colour
 * matches within ΔE2000; a dimension matches on the pixel value, and a pill
 * matches any pill token. Off-token values carry the nearest token when one is
 * close enough to replace them with, worst offenders first.
 */
export function checkConformance(result: BrandingResult, tokens: DesignToken[], options: ConformanceOptions = {}): ConformanceReport {
  const byKind = (kind: TokenKind) => tokens.filter((t) => t.kind === kind);
  const colorTokens = byKind('color');
  const generic = byKind('dimension');
  const orGeneric = (own: DesignToken[]) => (own.length ? own : generic);
  const kindTokens: Record<'radius' | 'fontSize', DesignToken[]> = { radius: orGeneric(byKind('radius')), fontSize: orGeneric(byKind('fontSize')) };
  const maxDeltaE = options.colorDeltaE ?? COLOR_MATCH_DELTA_E;
  const offToken: OffTokenValue[] = [];
  const categories: Record<ConformanceCategory, CategoryConformance> = {
    color: { checked: 0, offToken: 0, tokens: colorTokens.length },
    radius: { checked: 0, offToken: 0, tokens: kindTokens.radius.length },
    fontSize: { checked: 0, offToken: 0, tokens: kindTokens.fontSize.length },
  };

  for (const r of renderedColors(result)) {
    categories.color.checked++;
    const near = nearestColor(r.value, colorTokens);
    if (near && near.distance <= maxDeltaE) continue;
    categories.color.offToken++;
    const suggest = near && near.distance <= Math.max(SUGGEST_DELTA_E, maxDeltaE) ? near : null;
    offToken.push({
      category: 'color', value: r.value, count: r.count,
      nearest: suggest ? { name: suggest.token.name, value: String(suggest.token.value) } : null,
      distance: suggest ? round(suggest.distance) : null,
    });
  }

  const dimensionRows: Array<['radius' | 'fontSize', Rendered[]]> = [
    ['radius', renderedRadii(result)],
    ['fontSize', renderedFontSizes(result)],
  ];
  for (const [category, rows] of dimensionRows) {
    for (const r of rows) {
      categories[category].checked++;
      const px = Number.parseFloat(r.value);
      const near = (category === 'radius' ? nearestRadius : nearestDimension)(px, kindTokens[category]);
      if (near && near.distance === 0) continue;
      categories[category].offToken++;
      const suggest = near && closeEnough(px, near) ? near : null;
      offToken.push({
        category, value: r.value, count: r.count,
        nearest: suggest ? { name: suggest.token.name, value: `${suggest.token.value}px` } : null,
        distance: suggest ? round(suggest.distance) : null,
      });
    }
  }

  offToken.sort((a, b) => b.count - a.count || a.category.localeCompare(b.category) || a.value.localeCompare(b.value));
  return {
    checkedAt: options.checkedAt ?? new Date().toISOString(),
    url: result.url,
    commit: options.commit ?? null,
    tokenSources: [...new Set(tokens.map((t) => t.source))],
    tokens: { color: colorTokens.length, radius: kindTokens.radius.length, fontSize: kindTokens.fontSize.length, dimension: byKind('dimension').length },
    categories,
    offToken,
  };
}

/** The commit a pipeline is checking, from the variables CI systems set. */
export function commitFromEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  return env.GITHUB_SHA || env.BUILD_SOURCEVERSION || env.CI_COMMIT_SHA || env.BITBUCKET_COMMIT || null;
}

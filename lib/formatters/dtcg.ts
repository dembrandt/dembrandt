/**
 * DTCG (W3C Design Tokens CG) format exporter
 * Converts dembrandt extraction output to W3C DTCG format
 * Spec: https://www.designtokens.org/TR/2025.10/format/
 */

import { mostUsed, uniformRadius } from './tailwind.js';
import { parseCssColor, serializeHex } from '../color-parse.js';
import { parseShadow } from '../shadow-parse.js';
import { buildDembrandtProvenance, EXTENSION_KEY } from '../version.js';
import type { BrandingResult } from '../types.js';

interface DtcgColorValue {
  colorSpace: string;
  components: number[];
  hex: string;
  alpha?: number;
}

const thousandth = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Convert a CSS color to the DTCG color format: sRGB components 0-1, #rrggbb, and alpha when not opaque.
 * Spec: https://www.designtokens.org/TR/2025.10/format/#color
 * A color that cannot be read is noted in `skipped` and left out.
 */
function toDtcgColor(color: string, skipped: Set<string>): DtcgColorValue | null {
  const parsed = parseCssColor(color);
  if (!parsed) {
    skipped.add(String(color).slice(0, 80));
    return null;
  }
  const { r, g, b, a } = parsed;
  return {
    colorSpace: 'srgb',
    components: [r, g, b].map((channel) => thousandth(channel / 255)),
    hex: serializeHex({ r, g, b, a: 1 }),
    ...(a < 1 ? { alpha: thousandth(a) } : {}),
  };
}

/**
 * Convert a dimension value to W3C DTCG dimension format.
 *
 * DTCG restricts dimensions to px or rem. We normalize what we can (em → rem,
 * 1:1, the closest valid unit) and return null for anything inexpressible
 * (%, vw, vh, unitless). Callers must skip the token/field on null rather than
 * emit an invalid dimension. The value stays in the native output regardless.
 *
 * @param {string | number | { px?: number } | null | undefined} value
 * @returns {{ value: number, unit: 'px' | 'rem' } | null}
 */
function toDtcgDimension(value) {
  let num;
  let unit = 'px';

  if (typeof value === 'string') {
    // Ignore anything in parentheses, e.g. "16px (1.00rem)"
    const cleanValue = value.split('(')[0].trim();
    const match = cleanValue.match(/^([-\d.]+)\s*([a-z%]*)$/i);
    if (!match) return null;
    num = parseFloat(match[1]);
    unit = (match[2] || 'px').toLowerCase();
  } else if (typeof value === 'number') {
    num = value;
  } else if (value && typeof value === 'object' && value.px !== undefined) {
    num = value.px;
  } else {
    num = parseFloat(value);
  }

  if (!Number.isFinite(num)) return null;
  if (unit === 'em') unit = 'rem'; // closest valid DTCG unit; 1em ≈ 1rem at root
  if (unit !== 'px' && unit !== 'rem') return null; // %, vw, vh, etc.: inexpressible

  return { value: num, unit };
}

/**
 * Sanitize token names to be W3C compliant
 * - Cannot start with $
 * - Cannot contain {, }, or .
 */
function sanitizeTokenName(name) {
  return name
    .replace(/^\$/, '')
    .replace(/[{}.]/g, '-')
    .replace(/\s+/g, '-')
    .toLowerCase();
}

/**
 * Export colors to DTCG format
 */
function exportColors(colors, skipped: Set<string>) {
  if (!colors || !colors.palette || colors.palette.length === 0) {
    return null;
  }

  const colorTokens: Record<string, any> = {};

  // Add semantic colors if available
  if (colors.semantic) {
    const semantic: Record<string, any> = {};
    for (const [key, value] of Object.entries(colors.semantic)) {
      if (value) {
        // Handle both direct color values and objects with color property
        const colorValue = typeof value === 'string' ? value : (value as { color?: string }).color;
        const $value = colorValue && toDtcgColor(colorValue, skipped);
        if ($value) semantic[sanitizeTokenName(key)] = { $type: 'color', $value };
      }
    }
    if (Object.keys(semantic).length > 0) {
      colorTokens.semantic = semantic;
    }
  }

  // Add palette colors (only high and medium confidence)
  const palette: Record<string, any> = {};
  colors.palette
    .filter(colorEntry => colorEntry.confidence !== 'low')
    .slice(0, 30) // Limit to top 30 colors
    .forEach((colorEntry, index) => {
      const $value = toDtcgColor(colorEntry.color, skipped);
      if (!$value) return;
      palette[`palette-${index + 1}`] = {
        $type: 'color',
        $value,
        $description: `Count: ${colorEntry.count || 0}, Confidence: ${colorEntry.confidence || 'unknown'}`
      };
    });

  if (Object.keys(palette).length > 0) {
    colorTokens.palette = palette;
  }

  return Object.keys(colorTokens).length > 0 ? colorTokens : null;
}

/**
 * Export typography to DTCG format
 */
function exportTypography(typography) {
  if (!typography || !typography.styles || typography.styles.length === 0) {
    return null;
  }

  const typographyTokens: Record<string, any> = {};

  // Export font families
  const uniqueFamilies = new Set();
  typography.styles.forEach(style => {
    if (style.family) {
      uniqueFamilies.add(style.family);
    }
  });

  if (uniqueFamilies.size > 0) {
    const fontFamilies: Record<string, any> = {};
    Array.from(uniqueFamilies).forEach((family, index) => {
      const name = sanitizeTokenName(family) || `font-${index + 1}`;
      fontFamilies[name] = {
        $type: 'fontFamily',
        $value: family
      };
    });
    typographyTokens['font-family'] = fontFamilies;
  }

  // Export text styles as composite typography tokens
  const groups = new Map<string, { base: string; value: Record<string, any>; count: number; assumed: boolean }>();
  typography.styles.forEach((style, index) => {
    // fontFamily and fontSize identify the style; without them a DTCG typography
    // token cannot be both valid and honest, so skip rather than fabricate.
    if (!style.family || !style.size) return;

    // fontSize must be expressible as a px/rem dimension; skip the token if not
    // (e.g. a "%" size) rather than emit an invalid one. Size 0 is hidden text.
    const fontSize = toDtcgDimension(style.size);
    if (!fontSize || fontSize.value <= 0) return;

    const familyName = sanitizeTokenName(style.family) || `font-${index + 1}`;

    // DTCG typography is a composite that requires all five sub-fields. weight,
    // lineHeight and letterSpacing have legitimate CSS-normal defaults (400, 1.5,
    // 0px), so fill them when the source did not capture one. That is the
    // computed-normal value, not invented brand data.
    // DTCG composite typography (§9.8): each sub-field is a RAW value of its
    // type (or a reference), NOT a nested {$type,$value} token. fontFamily is a
    // reference to the font-family token; the rest are raw dimension/number values.
    const value = {
      fontFamily: `{typography.font-family.${familyName}}`,
      fontSize,
      fontWeight: typeof style.weight === 'number' ? style.weight : parseInt(style.weight) || 400,
      lineHeight: parseFloat(style.lineHeight) || 1.5,
      letterSpacing: ((style.letterSpacing ?? style.spacing) && toDtcgDimension(style.letterSpacing ?? style.spacing)) || { value: 0, unit: 'px' }
    };
    const base = style.context ? `text-${sanitizeTokenName(style.context)}` : 'text';
    const key = `${base} ${JSON.stringify(value)}`;
    const group = groups.get(key) ?? { base, value, count: 0, assumed: true };
    group.count += Number(style.count) || 1;
    group.assumed &&= !parseFloat(style.lineHeight);
    groups.set(key, group);
  });

  const sorted = [...groups].sort(([aKey, a], [bKey, b]) =>
    b.value.fontSize.value - a.value.fontSize.value || (aKey < bKey ? -1 : 1)
  ).map(([, group]) => group);
  const leaders = new Map<string, typeof sorted[number]>();
  for (const group of sorted) if (group.count > (leaders.get(group.base)?.count ?? 0)) leaders.set(group.base, group);

  // Only the plain name follows usage, so a small change in counts does not rename the rest.
  const textStyles: Record<string, any> = {};
  for (const group of sorted) {
    const { base, value } = group;
    const sized = `${base}-${sanitizeTokenName(`${value.fontSize.value}${value.fontSize.unit}`)}-${value.fontWeight}`;
    let name = leaders.get(base) === group ? base : sized;
    for (let n = 2; name in textStyles; n++) name = `${sized}-${n}`;
    textStyles[name] = {
      $type: 'typography', $value: value,
      ...(group.assumed ? { $extensions: { [EXTENSION_KEY]: { assumed: ['lineHeight'] } } } : {}),
    };
  }

  if (Object.keys(textStyles).length > 0) {
    typographyTokens.style = textStyles;
  }

  return Object.keys(typographyTokens).length > 0 ? typographyTokens : null;
}

/**
 * Export spacing to DTCG format
 */
function exportSpacing(spacing) {
  if (!spacing || !spacing.commonValues || spacing.commonValues.length === 0) {
    return null;
  }

  const spacingTokens: Record<string, any> = {};

  mostUsed(spacing.commonValues, (entry: any) => entry?.px ?? entry, 12, undefined, 0).forEach(({ value }, index) => {
    const dim = toDtcgDimension(value);
    if (!dim) return; // inexpressible unit (%, vw, …): omit from DTCG output
    spacingTokens[`spacing-${index + 1}`] = { $type: 'dimension', $value: dim };
  });

  return Object.keys(spacingTokens).length > 0 ? spacingTokens : null;
}

/**
 * Export border radius to W3C format
 */
function exportBorderRadius(borderRadius) {
  if (!borderRadius || !borderRadius.values || borderRadius.values.length === 0) {
    return null;
  }

  const radiusTokens: Record<string, any> = {};

  mostUsed(borderRadius.values.filter(entry => entry.confidence !== 'low'), (entry: any) => uniformRadius(entry.value), 6, value => !toDtcgDimension(value), 0)
    .forEach(({ value }, index) => {
      const dim = toDtcgDimension(value);
      if (!dim) return; // e.g. a "50%" pill radius: no valid px/rem form, omit
      radiusTokens[`radius-${index + 1}`] = { $type: 'dimension', $value: dim };
    });

  return Object.keys(radiusTokens).length > 0 ? radiusTokens : null;
}

/**
 * Export borders to DTCG format
 */
function exportBorders(borders, skipped: Set<string>) {
  if (!borders || !borders.combinations || borders.combinations.length === 0) {
    return null;
  }

  const borderTokens: Record<string, any> = {};
  const widths: Record<string, any> = {};
  const colors: Record<string, any> = {};
  const seenWidths = new Set();
  const seenColors = new Set();

  // Extract unique widths and colors from combinations
  borders.combinations
    .filter(combo => combo.confidence !== 'low')
    .slice(0, 10)
    .forEach((combo) => {
      // Add width if not seen and expressible as px/rem
      if (combo.width && !seenWidths.has(combo.width)) {
        const dim = toDtcgDimension(combo.width);
        if (dim) {
          widths[`border-width-${seenWidths.size + 1}`] = { $type: 'dimension', $value: dim };
          seenWidths.add(combo.width);
        }
      }

      // Add color if not seen and valid
      if (combo.color && !seenColors.has(combo.color)) {
        const $value = toDtcgColor(combo.color, skipped);
        if ($value) {
          colors[`border-color-${seenColors.size + 1}`] = { $type: 'color', $value };
          seenColors.add(combo.color);
        }
      }
    });

  if (Object.keys(widths).length > 0) {
    borderTokens.width = widths;
  }

  if (Object.keys(colors).length > 0) {
    borderTokens.color = colors;
  }

  return Object.keys(borderTokens).length > 0 ? borderTokens : null;
}

/**
 * Export shadows to DTCG format
 */
function exportShadows(shadows, skipped: Set<string>) {
  if (!shadows || shadows.length === 0) {
    return null;
  }

  const shadowTokens: Record<string, any> = {};
  const zero = { value: 0, unit: 'px' };
  const dim = (v) => toDtcgDimension(v) || zero;

  shadows
    .filter(entry => entry.confidence !== 'low')
    .slice(0, 6)
    .forEach((entry, index) => {
      const layers = parseShadow(entry.shadow).map(layer => ({
        offsetX: dim(layer.offsetX),
        offsetY: dim(layer.offsetY),
        blur: dim(layer.blur),
        spread: dim(layer.spread),
        color: toDtcgColor(layer.color ?? '#000000', skipped),
        ...(layer.inset ? { inset: true } : {}),
      }));
      if (!layers.length || layers.some((layer) => !layer.color)) return;

      shadowTokens[`shadow-${index + 1}`] = {
        $type: 'shadow',
        $value: layers.length === 1 ? layers[0] : layers,
      };
    });

  return Object.keys(shadowTokens).length > 0 ? shadowTokens : null;
}

/**
 * Main export function - converts dembrandt output to W3C Design Tokens format
 */
export function toDtcgTokens(extractionResult: BrandingResult): Record<string, any> {
  const w3cTokens: Record<string, any> = {};
  const skipped = new Set<string>();

  // Document-level provenance + version contract. The DTCG $extensions mechanism
  // is the only sanctioned channel for vendor data, and the spec requires other
  // tools to preserve it across a round-trip. Single source of truth: version.js.
  w3cTokens.$extensions = {
    [EXTENSION_KEY]: buildDembrandtProvenance(extractionResult),
  };

  // Export colors
  const colors = exportColors(extractionResult.colors, skipped);
  if (colors) {
    w3cTokens.color = colors;
  }

  // Export typography
  const typography = exportTypography(extractionResult.typography);
  if (typography) {
    w3cTokens.typography = typography;
  }

  // Export spacing
  const spacing = exportSpacing(extractionResult.spacing);
  if (spacing) {
    w3cTokens.spacing = spacing;
  }

  // Export border radius
  const borderRadius = exportBorderRadius(extractionResult.borderRadius);
  if (borderRadius) {
    w3cTokens.radius = borderRadius;
  }

  // Export borders
  const borders = exportBorders(extractionResult.borders, skipped);
  if (borders) {
    w3cTokens.border = borders;
  }

  // Export shadows
  const shadows = exportShadows(extractionResult.shadows, skipped);
  if (shadows) {
    w3cTokens.shadow = shadows;
  }

  if (skipped.size) w3cTokens.$extensions[EXTENSION_KEY] = { ...w3cTokens.$extensions[EXTENSION_KEY], skippedColors: [...skipped] };

  return w3cTokens;
}

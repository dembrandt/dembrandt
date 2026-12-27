import type { BrandingResult } from '../types.js';
/**
 * Terminal Display Formatter
 *
 * Formats extracted brand data into clean, readable terminal output
 * with color swatches and minimal design.
 */

import chalk from 'chalk';
import { color } from './theme.js';
import { formatPageList } from '../run-summary.js';
import { convertColor, formatColor, gradeWcagPair, passesAA } from '../colors.js';
import type { ColorFormat } from '../colors.js';
import { renderableHeight } from '../extractors/control-box.js';
import { normalizeRadius } from '../radius-normalize.js';
import { parseShadowLayer, splitShadowLayers } from '../shadow-parse.js';

function visibleShadow(shadow: string): string {
  return splitShadowLayers(shadow)
    .filter((layer) => {
      const parsed = parseShadowLayer(layer);
      const paint = parsed?.color ? convertColor(parsed.color) : null;
      return !paint || !/, 0\)$/.test(paint.rgb);
    })
    .join(', ');
}

function shortShadowOf(shadow: string): string {
  const visible = visibleShadow(shadow);
  return visible.length > 40 ? visible.substring(0, 37) + '...' : visible;
}

function hexOf(formats: { hex: string; rgb: string; hasAlpha: boolean }): string {
  const alpha = formats.hasAlpha ? parseFloat(formats.rgb.split(',')[3]) : NaN;
  return Number.isFinite(alpha) ? formats.hex + Math.round(alpha * 255).toString(16).padStart(2, '0') : formats.hex;
}

/**
 * Creates a clickable terminal link using ANSI escape codes
 * Supported in iTerm2, VSCode terminal, GNOME Terminal, Windows Terminal
 * @param {string} url - The URL to link to
 * @param {string} text - The text to display (defaults to url)
 * @returns {string} ANSI-formatted clickable link
 */
export function terminalLink(url, text = url) {
  // OSC 8 hyperlink format: \x1b]8;;URL\x1b\\TEXT\x1b]8;;\x1b\\
  return `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\`;
}

/**
 * Main display function - outputs formatted extraction results to terminal
 * @param {Object} data - Extraction results from extractBranding()
 */
export function displayResults(data: BrandingResult, options: { colorFormat?: ColorFormat } = {}) {
  const colorFormat: ColorFormat = options.colorFormat || 'hex';

  console.log('\n' + chalk.bold.cyan('🎨 Brand Extraction'));
  console.log(chalk.dim('│'));
  console.log(chalk.dim('├─') + ' ' + chalk.blue(terminalLink(data.url)));
  const timeString = new Date(data.extractedAt).toLocaleTimeString('en-US', {
    minute: '2-digit',
    second: '2-digit'
  });
  console.log(chalk.dim('├─') + ' ' + chalk.dim(timeString));
  if (data.pages && data.pages.length > 1) {
    const paths = formatPageList(data.pages.map(p => p.url));
    console.log(chalk.dim('├─') + ' ' + chalk.dim(`${data.pages.length} pages: ${paths}`));
  }
  displayCoverage(data.coverage);
  console.log(chalk.dim('│'));

  displayLogo(data.logo);
  displayFavicons(data.favicons);
  displayColors(data.colors, colorFormat);
  displayTypography(data.typography);
  displaySpacing(data.spacing);
  displayBorderRadius(data.borderRadius);
  displayBorders(data.borders, colorFormat);
  displayShadows(data.shadows);
  displayGradients(data.gradients);
  displayButtons(data.components?.buttons, colorFormat);
  displayBadges(data.components?.badges, colorFormat);
  displayRegions(data.components, colorFormat);
  displayInputs(data.components?.inputs, colorFormat);
  displayLinks(data.components?.links, colorFormat);
  displayBreakpoints(data.breakpoints);
  displayIconSystem(data.iconSystem);
  displayFrameworks(data.frameworks);
  displayMotion(data.motion);
  displayWcag(data.wcag);

  console.log(chalk.dim('│'));
  console.log(chalk.dim('└─') + ' ' + color.success('✓ Complete'));
  console.log('');
}

function displayLogo(logo) {
  if (!logo) return;

  console.log(chalk.dim('├─') + ' ' + chalk.bold('Logo'));

  if (logo.inline) {
    const colorInfo = logo.color ? ` · ${logo.color}` : '';
    console.log(chalk.dim('│  ├─') + ' ' + chalk.dim(`inline ${logo.source || 'svg'}${colorInfo}`));
    if (logo.url && logo.url !== '/') {
      console.log(chalk.dim('│  ├─') + ' ' + chalk.blue(terminalLink(logo.url)));
    }
  } else if (logo.url) {
    console.log(chalk.dim('│  ├─') + ' ' + chalk.blue(terminalLink(logo.url)));
  }

  if (logo.width && logo.height) {
    console.log(chalk.dim('│  ├─') + ' ' + chalk.dim(`${logo.width}×${logo.height}px`));
  }

  if (logo.safeZone) {
    const { top, right, bottom, left } = logo.safeZone;
    if (top > 0 || right > 0 || bottom > 0 || left > 0) {
      console.log(chalk.dim('│  └─') + ' ' + chalk.dim(`Safe zone: ${top}px ${right}px ${bottom}px ${left}px`));
    }
  }

  console.log(chalk.dim('│'));
}

function displayFavicons(favicons) {
  if (!favicons || favicons.length === 0) return;

  console.log(chalk.dim('├─') + ' ' + chalk.bold('Favicons'));

  favicons.forEach((favicon, index) => {
    const isLast = index === favicons.length - 1;
    const branch = isLast ? '└─' : '├─';
    const sizeInfo = favicon.sizes ? chalk.dim(` · ${favicon.sizes}`) : '';
    console.log(chalk.dim(`│  ${branch}`) + ' ' + `${color.info(favicon.type.padEnd(18))} ${terminalLink(favicon.url)}${sizeInfo}`);
  });

  console.log(chalk.dim('│'));
}

function normalizeColorFormat(colorString) {
  // Use the centralized color conversion utility
  const converted = convertColor(colorString);
  if (converted) {
    return converted;
  }

  // Fallback for unparseable colors
  return {
    hex: colorString,
    rgb: colorString,
    lch: colorString,
    oklch: colorString,
    hasAlpha: false
  };
}

// Swatch plus notation pair, as the component sections print a colour.
// Same rules as the palette: the primary column follows --color-format, the
// dim secondary never repeats it, and the swatch stays on hex because
// chalk.bgHex needs one and the identity column must not move.
function colorCell(colorString, colorFormat: ColorFormat = 'hex'): string {
  const raw = String(colorString);
  const formats = normalizeColorFormat(raw);
  const primary = colorFormat === 'source' ? raw : colorFormat === 'hex' ? hexOf(formats) : (formats[colorFormat] || formats.hex);
  const secondary = colorFormat === 'rgb' ? hexOf(formats) : formats.rgb;

  let swatch;
  try {
    swatch = chalk.bgHex(formats.hex)('  ');
  } catch {
    swatch = '  ';
  }

  return `${swatch} ${primary.padEnd(9)} ${secondary}`;
}

function displayColors(colors, colorFormat: ColorFormat = 'hex') {
  if (!colors) return;
  console.log(chalk.dim('├─') + ' ' + chalk.bold('Colors'));

  // All colors in one list with consistent formatting
  const allColors = [];

  // Add semantic colors
  if (colors.semantic) {
    (Object.entries(colors.semantic) as any[])
      .filter(([_, color]) => color && color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent')
      .forEach(([role, color]) => {
        const formats = normalizeColorFormat(color);
        allColors.push({
          hex: formats.hex,
          rgb: formats.rgb,
          lch: formats.lch,
          oklch: formats.oklch,
          hasAlpha: formats.hasAlpha,
          source: String(color),
          sourceRank: 1,
          label: role,
          type: 'semantic',
          confidence: 'high'
        });
      });
  }

  // Add CSS variables
  if (colors.cssVariables) {
    const limit = 15;
    (Object.entries(colors.cssVariables) as any[]).slice(0, limit).forEach(([name, varData]) => {
      try {
        // Handle both old format (string) and new format (object with value, lch, oklch)
        const colorValue = typeof varData === 'string' ? varData : varData.value;
        const formats = normalizeColorFormat(colorValue);

        // Use pre-computed LCH/OKLCH from extractor if available
        allColors.push({
          hex: formats.hex,
          rgb: formats.rgb,
          lch: (typeof varData === 'object' && varData.lch) || formats.lch,
          oklch: (typeof varData === 'object' && varData.oklch) || formats.oklch,
          hasAlpha: formats.hasAlpha,
          source: String(colorValue),
          sourceRank: 2,
          label: name,
          type: 'variable',
          confidence: 'high'
        });
      } catch {
        // Skip invalid colors
      }
    });
  }

  // Add palette colors - show high and medium confidence
  if (colors.palette) {
    const limit = 20;
    const filtered = colors.palette.filter(c => c.confidence === 'high' || c.confidence === 'medium');

    filtered.slice(0, limit).forEach(c => {
      const formats = normalizeColorFormat(c.color);
      allColors.push({
        hex: formats.hex,
        rgb: formats.rgb,
        lch: c.lch || formats.lch,
        oklch: c.oklch || formats.oklch,
        hasAlpha: formats.hasAlpha,
        source: String(c.color),
        sourceRank: 1,
        label: '',
        type: 'palette',
        confidence: c.confidence,
        role: c.role,
        onColor: c.onColor,
        hover: c.hover,
      });
    });
  }

  // Deduplicate colors by hex value
  const colorMap = new Map();
  allColors.forEach(color => {
    const key = color.hex.toLowerCase();
    if (colorMap.has(key)) {
      const existing = colorMap.get(key);
      // Merge labels
      if (color.label && !existing.label) {
        existing.label = color.label;
      } else if (color.label && existing.label) {
        // Split existing labels and check for exact match
        const existingLabels = existing.label.split(', ');
        if (!existingLabels.includes(color.label)) {
          existing.label = `${existing.label}, ${color.label}`;
        }
      }
      // A declared custom property is the only true authored notation, so it
      // outranks a computed value when both collapse to the same hex.
      if (color.source && (color.sourceRank || 0) > (existing.sourceRank || 0)) {
        existing.source = color.source;
        existing.sourceRank = color.sourceRank;
      }
      // Keep highest confidence
      const confidenceOrder = { high: 3, medium: 2, low: 1 };
      if (confidenceOrder[color.confidence] > confidenceOrder[existing.confidence]) {
        existing.confidence = color.confidence;
      }
    } else {
      colorMap.set(key, { ...color });
    }
  });

  const uniqueColors = Array.from(colorMap.values());

  // Display each color on a single line: swatch, hex, role, rgb, oklch.
  // lch is omitted here for compactness but remains in JSON output.
  const primaryOf = (c) => {
    const notations = { hex: hexOf(c), rgb: c.rgb, lch: c.lch, oklch: c.oklch, source: c.source || c.hex };
    return notations[colorFormat] || c.hex;
  };
  const primaryWidth = Math.max(7, ...uniqueColors.map((c) => primaryOf(c).length));

  uniqueColors.forEach((entry, index) => {
    const { hex, rgb, label, confidence, role, onColor, hover } = entry;
    // Primary column follows --color-format; the swatch stays on hex because
    // chalk.bgHex needs one, and the identity column must remain stable.
    const primary = primaryOf(entry).padEnd(primaryWidth);
    // Secondary dim column never repeats the primary notation.
    const secondary = colorFormat === 'rgb' ? hexOf(entry) : rgb;
    const isLast = index === uniqueColors.length - 1;
    const branch = isLast ? '└─' : '├─';

    let conf;
    if (confidence === 'high') conf = color.success('●');
    else if (confidence === 'medium') conf = color.warning('●');
    else conf = chalk.gray('●');

    let swatch;
    try {
      swatch = chalk.bgHex(hex)('  ');
    } catch {
      swatch = '  ';
    }

    let onSwatch = '';
    if (onColor && role === 'accent') {
      try { onSwatch = ' on:' + chalk.bgHex(hex)(chalk.hex(onColor)(' Aa ')); } catch {}
    }

    // Show CSS variable names / roles in full. They are design-token identifiers
    // (e.g. --pm-radio-color); truncating them to fit a 15-col gutter hid the part
    // that identifies the token. Short labels still pad for alignment; long ones
    // extend and push the rgb column right rather than getting clipped.
    const rawLabel = label || (role && role !== 'palette' ? role : '');
    const labelText = chalk.dim(rawLabel.length > 15 ? rawLabel + ' ' : rawLabel.padEnd(15));
    const rgbText = chalk.dim((secondary || '').padEnd(20));

    // Derived states follow the same notation as the colour they belong to.
    const hoverText = (hover && role === 'accent')
      ? chalk.dim(` hover:${formatColor(hover, colorFormat === 'source' ? 'hex' : colorFormat)}`)
      : '';

    console.log(
      chalk.dim(`│  ${branch}`) + ' ' +
      `${conf} ${swatch} ${primary}  ` +
      labelText + ' ' +
      rgbText +
      onSwatch +
      hoverText
    );
  });

  const primaryEvidence = colors.semanticEvidence?.primary;
  if (primaryEvidence) {
    const tokens = primaryEvidence.tokens?.length ? ` (${primaryEvidence.tokens.slice(0, 2).join(', ')})` : '';
    const alternates = primaryEvidence.decision === 'refused' && primaryEvidence.alternates?.length
      ? ': ' + primaryEvidence.alternates.map((a) => a.color).join(' ') : '';
    console.log(chalk.dim(`│  primary ${primaryEvidence.decision}, ${primaryEvidence.reason}${tokens}${alternates}`));
  }

  const cssVarLimit = 15;
  const paletteLimit = 20;
  const remaining = (colors.cssVariables ? Math.max(0, Object.keys(colors.cssVariables).length - cssVarLimit) : 0) +
    (colors.palette ? Math.max(0, colors.palette.length - paletteLimit) : 0);
  if (remaining > 0) {
    console.log(chalk.dim(`│  └─`) + ' ' + chalk.dim(`+${remaining} more, all written by --save-output`));
  }
  console.log(chalk.dim('│'));
}

function displayCoverage(coverage) {
  if (!coverage) return;
  const tint = coverage.score >= 80 ? color.success : coverage.score >= 55 ? color.warning : chalk.red;
  console.log(chalk.dim('├─') + ' ' + tint(`${coverage.score}/100 consistent`) + chalk.dim(` across ${coverage.totalPages} pages`));
  if (!coverage.outliers.length) return;
  const shown = coverage.outliers.slice(0, 4).map((o) => `${o.family} ${o.token}`).join(', ');
  const rest = coverage.outliers.length - 4;
  console.log(chalk.dim('├─') + ' ' + chalk.dim(`page-local: ${shown}${rest > 0 ? `, +${rest} more` : ''}`));
}

function displayTypography(typography) {
  if (!typography) return;
  console.log(chalk.dim('├─') + ' ' + chalk.bold('Typography'));

  // Font sources with font-display
  const sources = [];
  if (typography.sources?.googleFonts?.length > 0) {
    sources.push(...typography.sources.googleFonts);
  }
  if (sources.length > 0) {
    const fontDisplayInfo = typography.sources?.fontDisplay ? ` · font-display: ${typography.sources.fontDisplay}` : '';
    console.log(chalk.dim('│  ├─') + ' ' + chalk.dim(`Fonts: ${sources.slice(0, 3).join(', ')}${fontDisplayInfo}`));
    if (sources.length > 3) {
      console.log(chalk.dim('│  ├─') + ' ' + chalk.dim(`+${sources.length - 3} more`));
    }
  }

  const fontUrls = typography.sources?.urls || [];
  if (fontUrls.length > 0) {
    fontUrls.slice(0, 3).forEach((url: string) => {
      console.log(chalk.dim('│  ├─') + ' ' + chalk.blue(terminalLink(url)));
    });
    if (fontUrls.length > 3) {
      console.log(chalk.dim('│  ├─') + ' ' + chalk.dim(`+${fontUrls.length - 3} more`));
    }
  }

  // Group styles by font family: collect unique sizes (largest first) and weights
  if (typography.styles?.length > 0) {
    const fontFamilies = new Map();

    typography.styles.forEach(style => {
      if (!style.family) return;

      if (!fontFamilies.has(style.family)) {
        fontFamilies.set(style.family, { sizeContexts: new Map(), weights: new Set() });
      }

      const familyData = fontFamilies.get(style.family);
      if (style.size) {
        const px = Math.round(parseFloat(style.size) || 0);
        if (px && !familyData.sizeContexts.has(px)) {
          familyData.sizeContexts.set(px, style.context || null);
        }
      }
      if (style.weight && style.weight !== 400) {
        familyData.weights.add(style.weight);
      }
    });

    let fontIndex = 0;
    const totalFonts = fontFamilies.size;

    for (const [family, data] of fontFamilies) {
      fontIndex++;
      const isFontLast = fontIndex === totalFonts;
      const fontBranch = isFontLast ? '└─' : '├─';

      const sizeTokens = [...data.sizeContexts.entries()]
        .sort((a: any, b: any) => b[0] - a[0])
        .map(([px, ctx]) => ctx ? `${px}px ${chalk.dim(`(${ctx})`)}` : `${px}px`);
      const sizeList = sizeTokens.length
        ? ' ' + chalk.dim('[ ') + sizeTokens.join(', ') + chalk.dim(' ]')
        : '';

      console.log(chalk.dim(`│  ${fontBranch}`) + ' ' + chalk.bold(family) + sizeList);

      const weights = [...data.weights].sort((a: any, b: any) => a - b);
      if (weights.length) {
        const indent = isFontLast ? '   ' : '│  ';
        console.log(chalk.dim(`│  ${indent}└─`) + ' ' + chalk.dim('Weights: ') + weights.join(', '));
      }
    }
  }

  // Variable-font axes actually exercised on the page (e.g. wght 300–800).
  const axes = typography.sources?.variableAxes || [];
  if (axes.length > 0) {
    const list = axes
      .map(a => chalk.bold(a.axis) + chalk.dim(a.min === a.max ? ` ${a.min}` : ` ${a.min}–${a.max}`))
      .join('  ');
    console.log(chalk.dim('│  ├─') + ' ' + chalk.dim('Variable axes: ') + list);
  }

  // Enabled OpenType features (stylistic sets, ligatures, etc.).
  const otf = typography.sources?.openTypeFeatures || [];
  if (otf.length > 0) {
    console.log(chalk.dim('│  ├─') + ' ' + chalk.dim('OpenType: ') + otf.slice(0, 10).join(', '));
  }

  console.log(chalk.dim('│'));
}

function displaySpacing(spacing) {
  // Sections degrade to silence rather than crashing the whole render: a payload
  // can reach here from a merge, the MCP tools or an App round trip, not just
  // from a fresh extraction where the extractor guarantees the shape.
  if (!spacing) return;
  const values = Array.isArray(spacing.commonValues) ? spacing.commonValues : [];
  console.log(chalk.dim('├─') + ' ' + chalk.bold('Spacing'));
  console.log(chalk.dim('│  ├─') + ' ' + chalk.dim(`System: ${spacing.scaleType ?? 'unknown'}`));
  values.slice(0, 15).forEach((v, index) => {
    const isLast = index === Math.min(values.length, 15) - 1;
    const branch = isLast ? '└─' : '├─';
    // px is typed string | number; a merged payload can carry the number.
    console.log(chalk.dim(`│  ${branch}`) + ' ' + `${String(v.px ?? '').padEnd(8)} ${chalk.dim(v.rem ?? '')}`);
  });
  console.log(chalk.dim('│'));
}

function displayBorderRadius(borderRadius) {
  if (!borderRadius || !Array.isArray(borderRadius.values) || borderRadius.values.length === 0) return;

  const highConfRadius = borderRadius.values.filter(r => r.confidence === 'high' || r.confidence === 'medium');
  if (highConfRadius.length === 0) return;

  console.log(chalk.dim('├─') + ' ' + chalk.bold('Border Radius'));

  highConfRadius.slice(0, 12).forEach((r, index) => {
    const isLast = index === highConfRadius.slice(0, 12).length - 1;
    const branch = isLast ? '└─' : '├─';
    const elements = r.elements && r.elements.length > 0
      ? chalk.dim(` (${r.elements.join(', ')})`)
      : '';
    console.log(chalk.dim(`│  ${branch}`) + ' ' + `${r.value}${elements}`);
  });

  console.log(chalk.dim('│'));
}

function displayBorders(borders, colorFormat: ColorFormat = 'hex') {
  if (!borders) return;

  const hasCombinations = borders.combinations && borders.combinations.length > 0;
  if (!hasCombinations) return;

  const highConfCombos = borders.combinations.filter(c => c.confidence === 'high' || c.confidence === 'medium');
  if (highConfCombos.length === 0) return;

  console.log(chalk.dim('├─') + ' ' + chalk.bold('Borders'));

  highConfCombos.slice(0, 10).forEach((combo, index) => {
    const isLast = index === Math.min(highConfCombos.length, 10) - 1;
    const branch = isLast ? '└─' : '├─';
    const conf = combo.confidence === 'high' ? color.success('●') : color.warning('●');

    const elementsText = combo.elements && combo.elements.length > 0
      ? chalk.dim(` (${combo.elements.join(', ')})`)
      : '';

    console.log(
      chalk.dim(`│  ${branch}`) + ' ' +
      `${conf} ${combo.width} ${combo.style} ${colorCell(combo.color, colorFormat)}` +
      elementsText
    );
  });

  if (highConfCombos.length > 10) {
    console.log(chalk.dim('│  └─') + ' ' + chalk.dim(`+${highConfCombos.length - 10} more`));
  }

  console.log(chalk.dim('│'));
}

function displayShadows(shadows) {
  if (!shadows || shadows.length === 0) return;

  const seen = new Set<string>();
  const highConfShadows = shadows
    .filter(s => s.confidence === 'high' || s.confidence === 'medium')
    .map(s => ({ ...s, shadow: visibleShadow(s.shadow) }))
    .filter(s => s.shadow && !seen.has(s.shadow) && seen.add(s.shadow));
  if (highConfShadows.length === 0) return;

  // Sort by confidence first (high > medium), then by count
  const sorted = highConfShadows.sort((a: any, b: any) => {
    const confOrder = { 'high': 2, 'medium': 1 };
    const confDiff = (confOrder[b.confidence] || 0) - (confOrder[a.confidence] || 0);
    if (confDiff !== 0) return confDiff;
    return (b.count || 0) - (a.count || 0); // Higher count first
  });

  console.log(chalk.dim('├─') + ' ' + chalk.bold('Shadows'));
  sorted.slice(0, 8).forEach((s, index) => {
    const isLast = index === Math.min(sorted.length, 8) - 1 && sorted.length <= 8;
    const branch = isLast ? '└─' : '├─';
    const conf = s.confidence === 'high' ? color.success('●') : color.warning('●');
    console.log(chalk.dim(`│  ${branch}`) + ' ' + `${conf} ${s.shadow}`);
  });
  if (highConfShadows.length > 8) {
    console.log(chalk.dim('│  └─') + ' ' + chalk.dim(`+${highConfShadows.length - 8} more`));
  }
  console.log(chalk.dim('│'));
}

function displayGradients(gradients) {
  if (!gradients || gradients.length === 0) return;

  console.log(chalk.dim('├─') + ' ' + chalk.bold('Gradients'));
  gradients.slice(0, 5).forEach((g, i) => {
    const isLast = i === Math.min(gradients.length, 5) - 1;
    const branch = isLast ? '└─' : '├─';
    const typeLabel = g.type ? chalk.dim(`${g.type} · `) : '';
    const uniqueStops = [...new Set((g.stopColors || []).map(c => {
      const m = c && c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      return m ? `#${parseInt(m[1]).toString(16).padStart(2,'0')}${parseInt(m[2]).toString(16).padStart(2,'0')}${parseInt(m[3]).toString(16).padStart(2,'0')}` : null;
    }).filter(Boolean))];
    const stops = uniqueStops.slice(0, 5).map((hex: any) => chalk.bgHex(hex)('  ')).join(' ');
    const countLabel = g.count > 1 ? chalk.dim(` ×${g.count}`) : '';
    console.log(chalk.dim(`│  ${branch}`) + ' ' + typeLabel + (stops || chalk.dim(g.gradient.slice(0, 50) + '…')) + countLabel);
  });
  console.log(chalk.dim('│'));
}

function displayButtons(buttons, colorFormat: ColorFormat = 'hex') {
  if (!buttons || buttons.length === 0) return;

  const highConfButtons = buttons.filter(b => b.confidence === 'high');
  if (highConfButtons.length === 0) return;

  console.log(chalk.dim('├─') + ' ' + chalk.bold('Buttons'));

  highConfButtons.slice(0, 6).forEach((btn, btnIndex) => {
    const isLastBtn = btnIndex === Math.min(highConfButtons.length, 6) - 1 && highConfButtons.length <= 6;
    const btnBranch = isLastBtn ? '└─' : '├─';
    const btnIndent = isLastBtn ? '   ' : '│  ';

    // Show button variant header
    try {
      const defaultBg = btn.states.default.backgroundColor;
      const isTransparent = defaultBg.includes('rgba(0, 0, 0, 0)') || defaultBg === 'transparent';

      if (btn.states.default.backgroundImage) {
        console.log(chalk.dim(`│  ${btnBranch}`) + ' ' + chalk.bold('Variant: gradient') + ' ' + chalk.dim(btn.states.default.backgroundImage));
      } else if (isTransparent) {
        console.log(chalk.dim(`│  ${btnBranch}`) + ' ' + chalk.bold('Variant: transparent'));
      } else {
        console.log(chalk.dim(`│  ${btnBranch}`) + ' ' + chalk.bold(`Variant: ${colorCell(defaultBg, colorFormat)}`));
      }
    } catch {
      console.log(chalk.dim(`│  ${btnBranch}`) + ' ' + chalk.bold(`Variant: ${btn.states.default.backgroundColor}`));
    }

    // Display states
    {
      const state = btn.states.default;
      const isLastState = !(btn.states.hover || btn.states.focus || btn.states.active);
      const stateIndent = isLastState ? '   ' : '│  ';

      console.log(chalk.dim(`│  ${btnIndent}${isLastState ? '└─' : '├─'}`) + ' ' + color.info(btn.disabled ? 'Disabled' : 'Default'));

      const props = [];

      // Only show properties that exist and are meaningful
      if (state.backgroundColor && state.backgroundColor !== 'rgba(0, 0, 0, 0)' && state.backgroundColor !== 'transparent') {
        props.push({ key: 'bg', value: colorCell(state.backgroundColor, colorFormat) });
      }

      if (state.color) {
        props.push({ key: 'text', value: colorCell(state.color, colorFormat) });
      }

      if (renderableHeight(btn.box)) {
        props.push({ key: 'height', value: `${renderableHeight(btn.box)}px` });
      }
      if (state.padding && state.padding !== '0px') {
        props.push({ key: 'padding', value: state.padding });
      }
      if (state.borderRadius && state.borderRadius !== '0px') {
        props.push({ key: 'radius', value: normalizeRadius(state.borderRadius) });
      }

      if (state.border && state.border !== 'none' && !state.border.includes('0px')) {
        props.push({ key: 'border', value: state.border });
      }

      if (state.boxShadow && state.boxShadow !== 'none' && visibleShadow(state.boxShadow)) {
        props.push({ key: 'shadow', value: shortShadowOf(state.boxShadow) });
      }

      if (state.outline && state.outline !== 'none') {
        props.push({ key: 'outline', value: state.outline });
      }

      if (state.transform && state.transform !== 'none') {
        props.push({ key: 'transform', value: state.transform });
      }

      if (state.opacity && state.opacity !== '1') {
        props.push({ key: 'opacity', value: state.opacity });
      }

      // Display properties
      props.forEach((prop, propIndex) => {
        const isLastProp = propIndex === props.length - 1;
        const propBranch = isLastProp ? '└─' : '├─';
        console.log(
          chalk.dim(`│  ${btnIndent}${stateIndent}${propBranch}`) + ' ' +
          chalk.dim(`${prop.key}: `) + `${prop.value}`
        );
      });
    }
    displayStates(`│  ${btnIndent}`, btn.states, colorFormat);
  });

  if (highConfButtons.length > 6) {
    console.log(chalk.dim('│  └─') + ' ' + chalk.dim(`+${highConfButtons.length - 6} more`));
  }
  console.log(chalk.dim('│'));
}

/** One line per measured state, under the component it belongs to. */
function displayStates(indent: string, states, colorFormat: ColorFormat) {
  const measured = ['hover', 'focus', 'active'].filter((name) => states?.[name]);
  measured.forEach((name, i) => {
    const s = states[name];
    const props = [
      ['bg', s.backgroundColor && colorCell(s.backgroundColor, colorFormat)], ['fill', s.backgroundImage],
      ['text', s.color && colorCell(s.color, colorFormat)], ['border', s.border],
      ['shadow', s.boxShadow && (visibleShadow(s.boxShadow) ? shortShadowOf(s.boxShadow) : 'none')], ['outline', s.outline],
      ['decoration', s.textDecoration], ['transform', s.transform], ['scale', s.scale], ['translate', s.translate], ['opacity', s.opacity],
    ].filter(([, value]) => value);
    console.log(chalk.dim(`${indent}${i === measured.length - 1 ? '└─' : '├─'}`) + ' ' + color.info(name[0].toUpperCase() + name.slice(1)) + ' ' +
      props.map(([key, value]) => chalk.dim(`${key}: `) + value).join('  '));
  });
}

function displayRegions(components, colorFormat: ColorFormat = 'hex') {
  const rows = [
    ...(components?.navigation ?? []).flatMap((nav) => [
      [nav.region, `${nav.box?.width}×${nav.box?.height}`, nav.backgroundColor, nav.states],
      ...(nav.rows ?? []).map((row, i) => [`${nav.region} row ${i + 1}`, `${nav.box?.width}×${row.height}`, row.backgroundColor]),
    ]),
    ...(components?.cards ?? []).map((card) => [`card ×${card.count}`, `${card.box?.width}×${card.box?.height}`, card.states?.default?.backgroundColor, card.states]),
    ...(components?.sections ?? []).slice(0, 12).map((s) => [s.hero ? 'hero section' : 'section', `${s.box?.width}×${s.box?.height}${s.space ? `, space ${s.space.top}/${s.space.bottom}` : ''}${s.content ? `, content ${s.content.width}` : ''}`, s.backgroundColor]),
    ...(components?.tabs ?? []).map((t) => [`tabs ×${t.tabs}`, `${t.box?.width}×${t.box?.height}`, t.selected?.backgroundColor ?? t.states?.default?.backgroundColor, t.states]),
    ...(components?.accordions ?? []).map((a) => [`accordion ×${a.count}`, `${a.box?.width}×${a.box?.height}`, a.states?.default?.backgroundColor, a.states]),
    ...(components?.iconButtons ?? []).map((b) => [`icon button ×${b.count}`, `${b.box?.width}×${b.box?.height}, icon ${b.icon?.width}`, b.states?.default?.backgroundColor, b.states]),
  ];
  if (!rows.length) return;
  console.log(chalk.dim('├─') + ' ' + chalk.bold('Navigation, Sections & Cards'));
  rows.forEach(([name, size, fill, states], i) => {
    const last = i === rows.length - 1;
    console.log(chalk.dim(`│  ${last ? '└─' : '├─'}`) + ' ' + color.info(name) + ' ' + chalk.dim(size) + (fill ? ' ' + colorCell(fill, colorFormat) : ''));
    displayStates(`│  ${last ? '   ' : '│  '}`, states, colorFormat);
  });
}

function displayBadges(badges, colorFormat: ColorFormat = 'hex') {
  if (!badges || !badges.all || badges.all.length === 0) return;

  const highConfBadges = badges.all.filter(b => b.confidence === 'high');
  if (highConfBadges.length === 0) return;

  console.log(chalk.dim('├─') + ' ' + chalk.bold('Badges / Tags / Pills'));

  // Group by variant
  const variants = ['error', 'warning', 'success', 'info', 'neutral'];
  const variantLabels = {
    error: 'Error',
    warning: 'Warning',
    success: 'Success',
    info: 'Info',
    neutral: 'Neutral'
  };

  let displayedCount = 0;
  const maxDisplay = 8;

  variants.forEach((variantKey, variantIndex) => {
    if (displayedCount >= maxDisplay) return;

    const variantBadges = highConfBadges.filter(b => b.variant === variantKey);
    if (variantBadges.length === 0) return;

    const isLastVariant = variantIndex === variants.length - 1 || displayedCount + variantBadges.length >= maxDisplay;
    const variantBranch = isLastVariant && displayedCount + variantBadges.length >= maxDisplay ? '└─' : '├─';
    const variantIndent = isLastVariant && displayedCount + variantBadges.length >= maxDisplay ? '   ' : '│  ';

    console.log(chalk.dim(`│  ${variantBranch}`) + ' ' + chalk.bold(variantLabels[variantKey]));

    const badgesToShow = variantBadges.slice(0, Math.min(2, maxDisplay - displayedCount));

    badgesToShow.forEach((badge, badgeIndex) => {
      if (displayedCount >= maxDisplay) return;

      const isLastBadge = badgeIndex === badgesToShow.length - 1;
      const badgeBranch = isLastBadge ? '└─' : '├─';
      const badgeIndent = isLastBadge ? '   ' : '│  ';

      // Show badge type
      const typeLabel = badge.isRounded ? 'Pill' : badge.styleType === 'outline' ? 'Outline' : badge.styleType === 'subtle' ? 'Subtle' : 'Filled';
      console.log(chalk.dim(`│  ${variantIndent}${badgeBranch}`) + ' ' + color.info(typeLabel));

      const props = [];

      // Background color
      if (badge.backgroundColor && badge.backgroundColor !== 'rgba(0, 0, 0, 0)' && badge.backgroundColor !== 'transparent') {
        props.push({ key: 'bg', value: colorCell(badge.backgroundColor, colorFormat) });
      }

      // Text color
      if (badge.color) {
        props.push({ key: 'text', value: colorCell(badge.color, colorFormat) });
      }

      // Other properties
      if (badge.padding && badge.padding !== '0px') {
        props.push({ key: 'padding', value: badge.padding });
      }
      if (badge.borderRadius && badge.borderRadius !== '0px') {
        props.push({ key: 'radius', value: normalizeRadius(badge.borderRadius) });
      }
      if (badge.fontSize) {
        props.push({ key: 'font-size', value: badge.fontSize });
      }
      if (badge.fontWeight && badge.fontWeight !== '400' && badge.fontWeight !== 'normal') {
        props.push({ key: 'font-weight', value: badge.fontWeight });
      }
      if (badge.border && badge.border !== 'none' && !badge.border.includes('0px')) {
        props.push({ key: 'border', value: badge.border });
      }

      // Display properties
      props.forEach((prop, propIndex) => {
        const isLastProp = propIndex === props.length - 1 && !badge.states?.hover;
        const propBranch = isLastProp ? '└─' : '├─';
        console.log(
          chalk.dim(`│  ${variantIndent}${badgeIndent}${propBranch}`) + ' ' +
          chalk.dim(`${prop.key}: `) + `${prop.value}`
        );
      });
      displayStates(`│  ${variantIndent}${badgeIndent}`, badge.states, colorFormat);

      displayedCount++;
    });
  });

  if (highConfBadges.length > maxDisplay) {
    console.log(chalk.dim('│  └─') + ' ' + chalk.dim(`+${highConfBadges.length - maxDisplay} more`));
  }
  console.log(chalk.dim('│'));
}

function displayInputs(inputs, colorFormat: ColorFormat = 'hex') {
  if (!inputs) return;

  const hasText = inputs.text && inputs.text.length > 0;
  const hasCheckbox = inputs.checkbox && inputs.checkbox.length > 0;
  const hasRadio = inputs.radio && inputs.radio.length > 0;
  const hasSelect = inputs.select && inputs.select.length > 0;

  if (!hasText && !hasCheckbox && !hasRadio && !hasSelect) return;

  console.log(chalk.dim('├─') + ' ' + chalk.bold('Inputs'));

  const displayGroup = (groupName, items, isLastGroup) => {
    if (!items || items.length === 0) return;

    const groupBranch = isLastGroup ? '└─' : '├─';
    const groupIndent = isLastGroup ? '   ' : '│  ';

    console.log(chalk.dim(`│  ${groupBranch}`) + ' ' + chalk.bold(groupName));

    items.forEach((input, index) => {
      const isLast = index === items.length - 1;
      const branch = isLast ? '└─' : '├─';
      const indent = isLast ? '   ' : '│  ';

      console.log(chalk.dim(`│  ${groupIndent}${branch}`) + ' ' + color.info((input.types ?? [input.specificType]).join(', ')));

      // Display default state
      const defaultState = input.states.default;
      console.log(chalk.dim(`│  ${groupIndent}${indent}├─`) + ' ' + color.info('Default'));

      const defaultProps = [];

      if (defaultState.backgroundColor && defaultState.backgroundColor !== 'rgba(0, 0, 0, 0)' && defaultState.backgroundColor !== 'transparent') {
        defaultProps.push({ key: 'bg', value: colorCell(defaultState.backgroundColor, colorFormat) });
      }

      if (defaultState.color) {
        defaultProps.push({ key: 'text', value: colorCell(defaultState.color, colorFormat) });
      }

      if (defaultState.border && defaultState.border !== 'none' && !defaultState.border.includes('0px')) {
        defaultProps.push({ key: 'border', value: defaultState.border });
      }

      if (renderableHeight(input.box)) {
        defaultProps.push({ key: 'height', value: `${renderableHeight(input.box)}px` });
      }

      if (defaultState.padding && defaultState.padding !== '0px') {
        defaultProps.push({ key: 'padding', value: defaultState.padding });
      }

      if (defaultState.borderRadius && defaultState.borderRadius !== '0px') {
        defaultProps.push({ key: 'radius', value: normalizeRadius(defaultState.borderRadius) });
      }

      defaultProps.forEach((prop, propIndex) => {
        const isLastProp = propIndex === defaultProps.length - 1;
        const propBranch = isLastProp ? '└─' : '├─';
        console.log(
          chalk.dim(`│  ${groupIndent}${indent}│  ${propBranch}`) + ' ' +
          chalk.dim(`${prop.key}: `) + `${prop.value}`
        );
      });

      displayStates(`│  ${groupIndent}${indent}`, input.states, colorFormat);
    });
  };

  let remaining = 0;
  if (hasText) remaining++;
  if (hasCheckbox) remaining++;
  if (hasRadio) remaining++;
  if (hasSelect) remaining++;

  if (hasText) {
    remaining--;
    displayGroup('Text Inputs', inputs.text, remaining === 0);
  }
  if (hasCheckbox) {
    remaining--;
    displayGroup('Checkboxes', inputs.checkbox, remaining === 0);
  }
  if (hasRadio) {
    remaining--;
    displayGroup('Radio Buttons', inputs.radio, remaining === 0);
  }
  if (hasSelect) {
    remaining--;
    displayGroup('Select Dropdowns', inputs.select, remaining === 0);
  }

  console.log(chalk.dim('│'));
}

function displayBreakpoints(breakpoints) {
  if (!breakpoints || breakpoints.length === 0) return;

  // Sort from larger to smaller, filtering out invalid entries
  const sorted = [...breakpoints]
    .filter(bp => bp.px && !isNaN(parseFloat(bp.px)))
    .sort((a: any, b: any) => {
      const aVal = parseFloat(a.px);
      const bVal = parseFloat(b.px);
      return bVal - aVal;
    });

  if (sorted.length === 0) return;

  console.log(chalk.dim('├─') + ' ' + chalk.bold('Breakpoints'));
  console.log(chalk.dim('│  └─') + ' ' + `${sorted.map(bp => bp.px).join(' → ')}`);
  console.log(chalk.dim('│'));
}

function displayLinks(links, colorFormat: ColorFormat = 'hex') {
  if (!links || links.length === 0) return;

  console.log(chalk.dim('├─') + ' ' + chalk.bold('Links'));

  links.slice(0, 6).forEach((link, linkIndex) => {
    const isLastLink = linkIndex === Math.min(links.length, 6) - 1;
    const linkBranch = isLastLink ? '└─' : '├─';
    const linkIndent = isLastLink ? '   ' : '│  ';

    // Show link variant header with color
    console.log(chalk.dim(`│  ${linkBranch}`) + ' ' + colorCell(link.color, colorFormat));

    // Display default state
    if (link.states && link.states.default) {
      const defaultState = link.states.default;
      const hasStates = link.states.hover || link.states.focus || link.states.active;
      const hasDecoration = defaultState.textDecoration && defaultState.textDecoration !== 'none';

      if (hasDecoration) {
        console.log(chalk.dim(`│  ${linkIndent}${hasStates ? '├─' : '└─'}`) + ' ' + color.info('Default') + ' ' + chalk.dim('decoration: ') + defaultState.textDecoration);
      }
      displayStates(`│  ${linkIndent}`, link.states, colorFormat);
    } else {
      // Fallback for old format
      if (link.textDecoration && link.textDecoration !== 'none') {
        console.log(chalk.dim(`│  ${linkIndent}└─`) + ' ' + chalk.dim(`decoration: ${link.textDecoration}`));
      }
    }
  });

  if (links.length > 6) {
    console.log(chalk.dim('│  └─') + ' ' + chalk.dim(`+${links.length - 6} more`));
  }

  console.log(chalk.dim('│'));
}

function displayIconSystem(iconSystem) {
  if (!iconSystem || iconSystem.length === 0) return;

  console.log(chalk.dim('├─') + ' ' + chalk.bold('Icon System'));
  iconSystem.forEach((system, index) => {
    const isLast = index === iconSystem.length - 1;
    const branch = isLast ? '└─' : '├─';
    const sizes = system.sizes ? ` · ${system.sizes.join(', ')}` : '';
    console.log(chalk.dim(`│  ${branch}`) + ' ' + `${system.name}${system.version ? ` ${system.version}` : ''} ${chalk.dim(system.type)}${sizes}`);
  });
  console.log(chalk.dim('│'));
}

function displayFrameworks(frameworks) {
  if (!frameworks || frameworks.length === 0) return;

  console.log(chalk.dim('├─') + ' ' + chalk.bold('Frameworks'));
  frameworks.forEach((fw, index) => {
    const isLast = index === frameworks.length - 1;
    const branch = isLast ? '└─' : '├─';
    const conf = fw.confidence === 'high' ? color.success('●') : color.warning('●');
    const share = typeof fw.coverage === 'number' ? chalk.dim(` · ${Math.round(fw.coverage * 100)}% of page`) : '';
    console.log(chalk.dim(`│  ${branch}`) + ' ' + `${conf} ${fw.name}${fw.version ? ` ${fw.version}` : ''}${share} ${chalk.dim(fw.evidence)}`);
  });
  console.log(chalk.dim('│'));
}

function displayMotion(motion) {
  if (!motion) return;
  // Defensive: a payload can arrive from a merge, the MCP tools or an older
  // extraction where one of these lists is absent.
  const durations = Array.isArray(motion.durations) ? motion.durations : [];
  const easings = Array.isArray(motion.easings) ? motion.easings : [];
  const animations = Array.isArray(motion.animations) ? motion.animations : [];
  if (durations.length === 0 && animations.length === 0) return;

  console.log(chalk.dim('├─') + ' ' + chalk.bold('Motion'));

  // Duration scale
  if (durations.length > 0) {
    const vals = durations.map(d => chalk.bold(d.value ?? d)).join('  ');
    console.log(chalk.dim('│  ├─') + ' ' + chalk.dim('Scale  ') + vals);
  }

  // Dominant easing
  if (easings.length > 0) {
    const top = easings[0];
    const typeLabel = top.type && top.type !== 'custom' ? chalk.dim(` (${top.type})`) : '';
    console.log(chalk.dim('│  ├─') + ' ' + chalk.dim('Easing ') + top.value + typeLabel);
  }

  // Per-context profiles
  const ctxEntries = (Object.entries(motion.contexts || {}) as any[]).filter(([, v]) => v.count > 0);
  if (ctxEntries.length > 0) {
    console.log(chalk.dim('│  ├─') + ' ' + chalk.dim('By context'));
    ctxEntries.forEach(([ctx, v], i) => {
      const isLast = i === ctxEntries.length - 1 && (motion.interactiveDeltas || []).length === 0 && animations.length === 0;
      const branch = isLast ? '└─' : '├─';
      const dur = v.durations.join(' / ');
      const easingLabel = v.easingType && v.easingType !== 'custom' ? ` · ${v.easingType}` : '';
      const props = v.props.length > 0 ? chalk.dim(` [${v.props.slice(0, 3).join(', ')}]`) : '';
      console.log(chalk.dim(`│  │  ${branch}`) + ' ' + chalk.bold(ctx) + chalk.dim(`  ${dur}${easingLabel}`) + props);
    });
  }

  // Interaction deltas (hover patterns)
  const deltas = (motion.interactiveDeltas || []);
  if (deltas.length > 0) {
    const seen = new Map();
    deltas.forEach(d => {
      const key = `${d.tag}:${d.pattern}`;
      if (!seen.has(key)) seen.set(key, d);
    });
    const unique = Array.from(seen.values());
    console.log(chalk.dim('│  ├─') + ' ' + chalk.dim('Hover patterns'));
    unique.slice(0, 6).forEach((d, i) => {
      const isLast = i === Math.min(unique.length, 6) - 1 && animations.length === 0;
      const branch = isLast ? '└─' : '├─';
      const label = d.text ? chalk.dim(` "${d.text}"`) : '';
      console.log(chalk.dim(`│  │  ${branch}`) + ' ' + chalk.bold(d.pattern) + chalk.dim(` ${d.tag}`) + label);
    });
  }

  // Keyframe animations
  if (animations.length > 0) {
    console.log(chalk.dim('│  └─') + ' ' + chalk.dim('Keyframes'));
    animations.slice(0, 6).forEach((a, i) => {
      const isLast = i === Math.min(animations.length, 6) - 1;
      const branch = isLast ? '└─' : '├─';
      const dur = a.duration ? chalk.dim(` ${a.duration}`) : '';
      const ctx = a.contexts?.length ? chalk.dim(` [${a.contexts.join(', ')}]`) : '';
      console.log(chalk.dim(`│     ${branch}`) + ' ' + a.name + dur + ctx);
    });
  }

  console.log(chalk.dim('│'));
}

function gradeOf(pair) {
  const grade = gradeWcagPair(pair);
  if (grade === 'fail') return color.error('fail');
  if (grade === 'AA-large') return pair.passAA === undefined ? color.warning('AA-Large') : color.success('AA large');
  return color.success(grade === 'AA' ? 'AA ' : grade);
}

function displayWcag(wcag) {
  if (!wcag || wcag.length === 0) return;

  console.log(chalk.dim('├─') + ' ' + chalk.bold('WCAG Contrast'));

  const staticPairs = wcag.filter(p => !p.source);
  const statePairs = wcag.filter(p => p.source === 'state');

  const passing = staticPairs.filter(p => passesAA(p));
  const failing = staticPairs.filter(p => !passesAA(p));
  const all = [...passing.slice(0, 5), ...failing.slice(0, 3)];

  function renderPair(pair, branch) {
    // chalk.bgHex throws on anything that is not a hex string, and a pair can
    // arrive from an older extraction or a hand-built payload without one.
    const swatch = (v) => {
      try { return chalk.bgHex(v)('  '); } catch { return '  '; }
    };
    const fgSwatch = swatch(pair.fg);
    const bgSwatch = swatch(pair.bg);
    const grade = gradeOf(pair);
    const ratio = chalk.bold(`${pair.ratio}:1`);
    const stateTag = pair.state ? chalk.dim(` [${pair.state}]`) : '';
    console.log(chalk.dim(`│  ${branch}`) + ' ' + `${fgSwatch} ${bgSwatch}  ${ratio}  ${grade}${stateTag}  ${chalk.dim(pair.fg + ' / ' + pair.bg)}`);
  }

  all.forEach((pair, i) => {
    const isLast = i === all.length - 1 && statePairs.length === 0;
    renderPair(pair, isLast ? '└─' : '├─');
  });

  if (statePairs.length > 0) {
    console.log(chalk.dim('│  ├─') + ' ' + chalk.bold('Interactive states'));
    const stateFailingFirst = [...statePairs.filter(p => !passesAA(p)), ...statePairs.filter(p => passesAA(p))].slice(0, 8);
    stateFailingFirst.forEach((pair, i) => {
      const isLast = i === stateFailingFirst.length - 1;
      renderPair(pair, isLast ? '└─' : '├─');
    });
  }

  console.log(chalk.dim('│'));
}

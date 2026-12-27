import type { PaletteColor } from '../types.js';
import { convertColor, deltaE } from '../colors.js';

type Fill = { hex: string; paints: string; count: number; area: number; state: string | null };

/** Colours that fill at least a quarter of the first screen but sit on too few elements for the palette. */
export function largeFills(occurrences: Fill[], palette: PaletteColor[], screen: number): PaletteColor[] {
  const fills = new Map<string, { count: number; area: number }>();
  for (const { hex, count, area } of occurrences.filter((row) => row.paints === 'fill' && !row.state)) {
    const sum = fills.get(hex) ?? { count: 0, area: 0 };
    fills.set(hex, { count: sum.count + count, area: sum.area + area });
  }
  const added: PaletteColor[] = [];
  for (const [hex, { count }] of [...fills].filter(([, { area }]) => area >= screen / 4).sort((a, b) => b[1].area - a[1].area)) {
    if ([...palette, ...added].some((entry) => deltaE(entry.normalized, hex) < 15)) continue;
    const { lch, oklch } = convertColor(hex) ?? {};
    added.push({ color: hex, normalized: hex, count, confidence: 'medium', sources: [LARGE_FILL], lch, oklch });
  }
  return added;
}

export const LARGE_FILL = 'large fill';

import type { Extraction } from './options.js';

const DETAIL = ['cssVariables', 'occurrences', 'detected'] as const;

/** The palette and roles an agent builds from. The bulk is named and counted, and returned only with full. */
export function colorView(data: Extraction, full = false) {
  const wcag = data.wcag ? { wcag: data.wcag } : {};
  if (full || !data.colors) return { url: data.url, colors: data.colors, ...wcag };
  const colors: Record<string, unknown> = { ...data.colors };
  const omitted: Record<string, number> = {};
  for (const key of DETAIL) {
    const value = data.colors[key];
    delete colors[key];
    const count = value ? Object.keys(value).length : 0;
    if (count > 0) omitted[key] = count;
  }
  return {
    url: data.url,
    colors,
    ...(Object.keys(omitted).length > 0 ? { omitted, next: 'Call get_color_palette with full: true for the omitted parts, on the job_id if there is one.' } : {}),
    ...wcag,
  };
}

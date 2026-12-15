import type { Extraction } from './options.js';

export function runWarnings(data: Extraction): string[] {
  return [
    ...(data.meta?.robotsWarnings ?? []),
    ...(data.meta?.errors ?? []).map((e) => (e.stage === 'page' ? `Page left out: ${e.reason}` : `${e.stage} could not be read, so its values are missing, not absent from the page: ${e.reason}`)),
  ];
}

/** A slice drops meta, and an empty palette from a failed extractor reads as a page without colours. */
export function withWarnings(view: unknown, data: Extraction): unknown {
  if (view === data || !view || typeof view !== 'object') return view;
  const warnings = runWarnings(data);
  return warnings.length > 0 ? { ...view, warnings } : view;
}

export function leftOut(first: Extraction, url: string, reason: string): void {
  if (first.meta) first.meta.errors = [...(first.meta.errors ?? []), { stage: 'page', reason: `${url}: ${reason}` }];
}

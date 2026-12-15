import type { Extraction } from './options.js';

export function runWarnings(data: Extraction): string[] {
  return [
    ...(data.meta?.robotsWarnings ?? []),
    ...(data.meta?.errors ?? []).map(({ stage, reason }) => {
      if (stage === 'page') return `Page left out: ${reason}`;
      if (stage === 'network') return `Not loaded: ${reason}`;
      return `${stage} could not be read, so its values are missing, not absent from the page: ${reason}`;
    }),
  ];
}

/** A slice drops meta, and an empty palette from a failed extractor reads as a page without colours. */
export function withWarnings(view: unknown, data: Extraction): unknown {
  if (view === data || !view || typeof view !== 'object') return view;
  const warnings = runWarnings(data);
  return warnings.length > 0 ? { ...view, warnings } : view;
}

function note(first: Extraction, stage: string, reason: string): void {
  if (first.meta) first.meta.errors = [...(first.meta.errors ?? []), { stage, reason }];
}

export function leftOut(first: Extraction, url: string, reason: string): void {
  note(first, 'page', `${url}: ${reason}`);
}

export function notReached(first: Extraction, host: string): void {
  note(first, 'network', `the page asked for ${host}, a local or private address`);
}

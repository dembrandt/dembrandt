import type { Extraction } from './options.js';

/** Every part of a run that failed or was refused, in words an agent can act on. */
export function runWarnings(data: Extraction): string[] {
  const { robotsWarnings = [], sessionWarnings = [], degraded = [], errors = [] } = data.meta ?? {};
  return [
    ...sessionWarnings,
    ...robotsWarnings,
    ...degraded.map((stage) => `The ${stage} pass failed, so what it adds is missing from this answer.`),
    ...errors.map(({ stage, reason }) => {
      if (stage === 'page') return `Page left out: ${reason}`;
      if (stage === 'network') return `Not loaded: ${reason}`;
      return `Reading ${stage} failed, so its values are missing or incomplete: ${reason}`;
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

const NAMED_HOSTS = 5;

/** The page picks these names, so only a few are repeated to the agent. */
export function notReached(first: Extraction, refused: Iterable<string>): void {
  const hosts = [...refused].filter((host) => !first.meta?.errors?.some((e) => e.reason.includes(`led the browser to ${host},`)));
  if (hosts.length === 0) return;
  const more = hosts.length > NAMED_HOSTS ? ` and ${hosts.length - NAMED_HOSTS} more` : '';
  note(first, 'network', `the page asked for local or private addresses: ${hosts.slice(0, NAMED_HOSTS).map((host) => host.slice(0, 100)).join(', ')}${more}`);
}

/** Names the crawled page its failures belong to, since a merge keeps the failures and loses the page. */
export function fromPage(page: Extraction): Extraction {
  if (page.meta?.errors) page.meta.errors = page.meta.errors.map(({ stage, reason }) => ({ stage, reason: `on ${page.url}: ${reason}` }));
  return page;
}

import { siteHost } from '../discovery.js';
import { count } from '../plural.js';
import type { BrandingResult } from '../types.js';
import { takeDom } from './sidecar.js';

export interface StructureRead {
  url: string;
  ms: number;
  file: string;
  yaml?: string;
  meta?: BrandingResult['meta'];
  error?: Error;
}

export interface StructureRun {
  /** Opens one page. `named` is false for a page a link led to. */
  read: (url: string, named: boolean, first: boolean) => Promise<BrandingResult>;
  onPage: (page: StructureRead) => void;
  /** Links are followed this many clicks from the named pages. */
  depth: number;
  maxPages: number;
  parallel?: number;
  mobile?: boolean;
}

/** output/<host>/dom.yaml for the first page and for a host's front page, dom-<path>.yaml for the rest. */
export function domFileNamer(ext = '.yaml'): (url: string) => string {
  const used = new Set<string>();
  return (url) => {
    const { hostname, pathname, search } = new URL(url);
    const slug = used.size === 0 ? '' : `${pathname}${search}`.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 80);
    const stem = `${hostname.replace(/^www\./, '')}/dom${slug && `-${slug}`}`;
    let file = `${stem}${ext}`;
    // Compared without case: macOS and Windows would write /About over /about.
    for (let n = 2; used.has(file.toLowerCase()); n++) file = `${stem}-${n}${ext}`;
    used.add(file.toLowerCase());
    return file;
  };
}

/** One page under two spellings: www, a trailing slash, a fragment. */
function pageKey(url: string): string {
  const { port, pathname, search } = new URL(url);
  return `${siteHost(url)}:${port}${pathname.replace(/\/$/, '')}${search}`;
}

/** An address covers its own path and everything below it. A file, as in /docs/index.html, covers its folder. */
export function isUnder(url: string, address: string): boolean {
  const base = new URL(address);
  const folder = base.pathname.replace(/\/[^/]*\.[^/]*$/, '').replace(/\/$/, '');
  const { port, pathname } = new URL(url);
  return siteHost(url) === siteHost(address) && port === base.port && `${pathname}/`.startsWith(`${folder}/`);
}

/** The first link of every page, then the second of every page, so that one big site does not fill the run. */
function interleave(lists: string[][]): string[] {
  const longest = Math.max(0, ...lists.map((l) => l.length));
  return Array.from({ length: longest }, (_, i) => lists.flatMap((l) => l.slice(i, i + 1))).flat();
}

/**
 * Reads the named pages, then the pages they link to, one click further at a time. The pages of one click are read
 * side by side and the next are picked when all have answered, so the same site gives the same pages on every run.
 */
export async function readStructures(named: string[], { read, onPage, depth, maxPages, parallel = 4, mobile }: StructureRun) {
  const fileFor = domFileNamer(mobile ? '.mobile.yaml' : '.yaml');
  const seen = new Set<string>();
  const fresh = (urls: string[]) => urls.filter((u) => !seen.has(pageKey(u)) && seen.add(pageKey(u)));
  const landed = new Set<string>();
  const scope = [...named];
  let blocked = false;
  let firstError: Error | undefined;
  let pages = 0;
  let failed = 0;
  let unread = 0;
  let level = fresh(named);

  for (let clicks = 0; ; clicks++) {
    const queue = level.map((url, i) => ({ url, i, file: fileFor(url) }));
    const links: string[][] = level.map(() => []);
    const worker = async () => {
      for (let job = queue.shift(); job && !blocked; job = queue.shift()) {
        const { url, i, file } = job;
        const start = Date.now();
        try {
          const result = await read(url, clicks === 0, clicks === 0 && i === 0);
          if (clicks > 0 && landed.has(pageKey(result.url))) continue;
          landed.add(pageKey(result.url));
          if (clicks === 0) scope.push(result.url);
          links[i] = result._discoveredLinks ?? [];
          onPage({ url: result.url, file, ms: Date.now() - start, yaml: takeDom(result), meta: result.meta });
          pages++;
        } catch (err) {
          const error = err instanceof Error ? err : new Error(String(err));
          if (clicks === 0 && i === 0) { firstError = error; return; }
          // A site that refuses one crawled page refuses the next ones too.
          if (clicks > 0 && (error as { code?: string }).code === 'PAGE_BLOCKED') blocked = true;
          onPage({ url, file, ms: Date.now() - start, error });
          failed++;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(parallel, level.length) }, worker));
    if (firstError) throw firstError;
    for (const key of landed) seen.add(key);

    const found = clicks < depth ? fresh(interleave(links).filter((u) => scope.some((address) => isUnder(u, address)))) : [];
    level = blocked ? [] : found.slice(0, Math.max(0, maxPages - pages));
    unread += found.length - level.length;
    if (level.length === 0) return { pages, failed, blocked, unread };
  }
}

export function structureLine({ url, file, ms, yaml, meta, error }: StructureRead): string {
  if (!yaml) return `! ${url} was not read: ${(error?.message ?? 'the page gave no structure').split('\n')[0]}`;
  const [head, body = ''] = yaml.split('\ndom:\n');
  const notes = [
    meta?.errorPage && 'looks like an error page',
    /^ {2}truncated: true$/m.test(head) && 'cut at 6000 elements',
  ].filter(Boolean);
  const lines = count(body.split('\n').filter(Boolean).length, 'line');
  return `💾 DOM saved (--dom): output/${file}  ${lines}, ${(ms / 1000).toFixed(1)} s${notes.length ? `  ! ${notes.join(', ')}` : ''}`;
}

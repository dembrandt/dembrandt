import { fetchFromPage } from './public-fetch.js';

/**
 * Page Discovery
 *
 * Discovers internal pages from a starting URL via DOM link extraction
 * or sitemap.xml parsing.
 */

/**
 * Score a URL path for importance (higher = more important).
 * Prioritizes shallow, navigational paths over blog posts / legal pages.
 */
export function scoreUrl(pathname) {
  const lc = pathname.toLowerCase();

  // Exclude noise
  const exclude = [
    /\/(login|signin|sign-in|signup|sign-up|register|auth)/,
    /\/(terms|privacy|legal|cookie|gdpr|tos)/,
    /\/(cdn-cgi|wp-admin|wp-content|wp-json)/,
    /\.(pdf|jpg|jpeg|png|gif|svg|webp|avif|ico|zip|tar|gz|mp4|mp3|webm|txt|md|xml|json|csv|rss|atom|css)$/,
    /\/tag\//,
    /\/author\//,
    /\/page\/\d+/,
    /\?/,  // query strings (shouldn't appear here but safety)
  ];
  if (exclude.some(r => r.test(lc))) return -1;

  let score = 100;

  // Prefer shallow paths
  const depth = (pathname.match(/\//g) || []).length;
  score -= depth * 10;

  // Boost key navigational pages
  const boosts = [
    [/^\/(pricing|plans?|cost)/, 30],
    [/^\/(about|company|team|story)/, 25],
    [/^\/(product|features?|solutions?)/, 25],
    [/^\/(enterprise|business|platform)/, 20],
    [/^\/(contact|demo|trial|start)/, 20],
    [/^\/(docs|documentation|developers?|api)/, 15],
    [/^\/(blog|resources|insights|news)/, 10],
  ];
  for (const [re, boost] of boosts as [RegExp, number][]) {
    if (re.test(lc)) { score += boost; break; }
  }

  return score;
}

/**
 * Discover internal links from an already-loaded Playwright page.
 * Call after extractBranding() has loaded and scrolled the page.
 *
 * @param {import('playwright-core').Page} page
 * @param {string} baseUrl - The starting URL (used to determine same-origin)
 * @param {number} maxPages - Maximum number of URLs to return
 * @param inScope - Which links count; by default those of the same origin
 * @returns {Promise<string[]>} Ordered list of URLs to crawl (excluding homepage)
 */
export async function discoverLinks(page, baseUrl, maxPages, inScope = (url: URL) => url.origin === new URL(baseUrl).origin) {
  const links = await page.evaluate(() => {
    const results = [];
    const navSelectors = [
      'nav a', 'header a', 'footer a',
      '[role="navigation"] a', '[aria-label*="nav"] a',
      '[data-nav] a', '.nav a', '.navbar a', '.header a', '.menu a',
    ];

    // Score links by location: nav/header/footer = 2, elsewhere = 1
    const scored = new Map(); // href → { pathname, locationScore }

    function addLinks(selector, locationScore) {
      document.querySelectorAll(selector).forEach(a => {
        try {
          const url = new URL(a.href);
          if (!/^https?:$/.test(url.protocol)) return;
          const pathname = url.pathname.replace(/\/$/, '') || '/';
          const href = url.origin + pathname;
          if (!scored.has(href) || scored.get(href).locationScore < locationScore) {
            scored.set(href, { pathname, locationScore });
          }
        } catch {}
      });
    }

    navSelectors.forEach(sel => addLinks(sel, 2));
    addLinks('a[href]', 1);

    scored.forEach(({ pathname, locationScore }, href) => {
      results.push({ href, pathname, locationScore });
    });

    return results;
  });

  // Remove homepage itself
  const { origin, pathname } = new URL(baseUrl);
  const homepage = origin + (pathname.replace(/\/$/, '') || '/');

  const scored = links
    .filter(l => l.href !== homepage && inScope(new URL(l.href)))
    .map(l => ({ ...l, score: scoreUrl(l.pathname) + (l.locationScore * 5) }))
    .filter(l => l.score >= 0)
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, maxPages).map(l => l.href);
}

const FETCH_OPTS = {
  headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Dembrandt/1.0)' },
};

/**
 * Discover sitemap URLs by checking robots.txt first, then common paths.
 * Returns the first sitemap XML that responds successfully.
 */
async function findSitemapUrls(origin, knownSitemaps: string[] = []) {
  // 1. Sitemap: directives. The caller has usually already read robots.txt for
  // the same origin, so re-reading it is a second request for one file.
  if (knownSitemaps.length > 0) return knownSitemaps;

  try {
    const res = await fetch(`${origin}/robots.txt`, {
      ...FETCH_OPTS,
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const text = await res.text();
      const sitemaps = [...text.matchAll(/^Sitemap:\s*(.+)$/gmi)]
        .map(m => m[1].trim())
        .filter(u => u.startsWith('http'));
      if (sitemaps.length > 0) return sitemaps;
    }
  } catch {}

  // 2. Fall back to common sitemap locations
  return [
    `${origin}/sitemap.xml`,
    `${origin}/sitemap_index.xml`,
    `${origin}/sitemap/sitemap-index.xml`,
  ];
}

/**
 * Fetch a single sitemap URL, returning its XML text or empty string.
 */
async function fetchSitemap(url, pageUrl: string) {
  try {
    const res = await fetchFromPage(url, pageUrl, {
      ...FETCH_OPTS,
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return '';
    const text = await res.text();
    return text.includes('<') ? text : ''; // sanity check for XML
  } catch {
    return '';
  }
}

/**
 * Discover pages from a site's sitemap.xml.
 * Checks robots.txt for Sitemap directives, then tries common paths.
 * Follows sitemapindex references one level deep.
 *
 * @param {string} baseUrl - The starting URL (should be post-redirect)
 * @param {number} maxPages - Maximum number of URLs to return
 * @param {string[]} knownSitemaps - Sitemap: directives already read from robots.txt
 * @returns {Promise<string[]>} List of URLs from sitemap (excluding homepage)
 */
export async function parseSitemap(baseUrl, maxPages, knownSitemaps: string[] = []) {
  const base = new URL(baseUrl);

  // Find and fetch sitemap(s)
  const candidates = await findSitemapUrls(base.origin, knownSitemaps);
  let xml = '';
  for (const candidate of candidates) {
    xml = await fetchSitemap(candidate, baseUrl);
    if (xml) break;
  }
  if (!xml) return [];

  // Also accept www/non-www variants of the same domain
  const acceptedHostnames = new Set([base.hostname]);
  if (base.hostname.startsWith('www.')) {
    acceptedHostnames.add(base.hostname.slice(4));
  } else {
    acceptedHostnames.add('www.' + base.hostname);
  }

  // Expand sitemapindex references up to two levels deep
  let allXml = xml;
  if (xml.includes('<sitemapindex')) {
    const extractLocs = (text) => [...text.matchAll(/<loc>\s*(https?:\/\/[^<]+)\s*<\/loc>/g)]
      .map(m => m[1].trim())
      .filter(u => { try { return acceptedHostnames.has(new URL(u).hostname); } catch { return false; } });

    const childUrls = extractLocs(xml).slice(0, 10);
    const childXmls = await Promise.all(childUrls.map(u => fetchSitemap(u, baseUrl)));

    // Check if children are also sitemapindex (e.g. Spotify's 3-level hierarchy)
    const grandchildFetches = [];
    const pageXmls = [];
    for (const childXml of childXmls) {
      if (!childXml) continue;
      if (childXml.includes('<sitemapindex')) {
        const gcUrls = extractLocs(childXml).slice(0, 3);
        grandchildFetches.push(...gcUrls.map(u => fetchSitemap(u, baseUrl)));
      } else {
        pageXmls.push(childXml);
      }
    }
    if (grandchildFetches.length > 0) {
      const gcXmls = await Promise.all(grandchildFetches);
      pageXmls.push(...gcXmls);
    }
    allXml = pageXmls.join('\n');
  }

  const homepagePath = base.pathname.replace(/\/$/, '') || '/';

  const urls = [...allXml.matchAll(/<loc>\s*(https?:\/\/[^<]+)\s*<\/loc>/g)]
    .map(m => m[1].trim())
    .filter(u => {
      try { return acceptedHostnames.has(new URL(u).hostname); }
      catch { return false; }
    })
    .map(u => {
      const p = new URL(u);
      return p.origin + (p.pathname.replace(/\/$/, '') || '/');
    });

  // Deduplicate
  const seen = new Set();
  const deduped = [];
  for (const u of urls) {
    const path = new URL(u).pathname;
    if (path === homepagePath) continue;
    if (seen.has(u)) continue;
    seen.add(u);
    deduped.push(u);
  }

  // Score and sort
  const scored = deduped
    .map(u => ({ href: u, score: scoreUrl(new URL(u).pathname) }))
    .filter(l => l.score >= 0)
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, maxPages).map(l => l.href);
}

/**
 * How many pages a multi-page run asked for, for meta.crawl.pagesRequested.
 * `sitemapMax` is the resolved cap passed to parseSitemap (crawlN - 1, or the
 * 20-page default when no --crawl N is given) — pagesRequested must read that
 * resolved cap, not crawlN directly, or the default-sitemap case reports null
 * instead of 21.
 */
export function computePagesRequested(opts: {
  hasExplicitPaths: boolean;
  explicitPathCount: number;
  isSitemap: boolean;
  sitemapMax: number | null;
  crawlN: number | null;
}): number | null {
  if (opts.hasExplicitPaths) return opts.explicitPathCount + 1;
  if (opts.isSitemap) return opts.sitemapMax !== null ? opts.sitemapMax + 1 : null;
  return opts.crawlN || null;
}

export function siteHost(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/\.$/, '').replace(/^www\./, '');
  } catch {
    return null;
  }
}

function sameSite(a: string, b: string): boolean {
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

/** Resolve paths, subdomains of the site (docs.example.com/guide) and absolute URLs against the page landed on. */
export function resolvePaths(baseUrl: string, paths: string[]): string[] {
  const base = new URL(baseUrl);
  const site = siteHost(baseUrl)!;
  return paths.map((path) => {
    if (/^https?:\/\//i.test(path)) return path;
    const host = siteHost(`${base.protocol}//${path}`);
    if (!path.startsWith('/') && host?.includes('.') && sameSite(host, site)) return `${base.protocol}//${path}`;
    return `${base.protocol}//${base.host}${path.startsWith('/') ? path : '/' + path}`;
  });
}

export function redirectedOffSite(landedUrl: string, requestedUrl: string, homeUrl: string): boolean {
  const landed = siteHost(landedUrl);
  if (landed === null) return false;
  return [requestedUrl, homeUrl].every((u) => {
    const other = siteHost(u);
    return other !== null && !sameSite(landed, other);
  });
}

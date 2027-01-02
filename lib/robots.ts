import { fetchFromPage } from "./public-fetch.js";

/** The name a site addresses us by in robots.txt. */
export const ROBOTS_AGENT = "Dembrandt";

interface RobotsRule {
  type: "allow" | "disallow";
  value: string;
}

interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
  delay?: number;
}

const ABSENT_STATUSES = new Set([404, 410]);

export type RobotsResult =
  | { status: "absent"; robotsUrl: string }
  | { status: "unavailable"; robotsUrl: string }
  | { status: "ok"; robotsUrl: string; allowed: boolean; rule: string | null };

export type RobotsRules =
  | { status: "absent" }
  | { status: "unavailable"; serverError?: true }
  | { status: "ok"; robotsUrl: string; rules: RobotsRule[]; sitemaps: string[]; delay?: number };

/**
 * Fetch and parse robots.txt for the target's origin once, so a multi-page
 * crawl can check every discovered URL against it without one request per page.
 */
export async function fetchRobotsRules(
  targetUrl: string,
  { timeoutMs = 5000, agent = ROBOTS_AGENT, fetchDeps }: { timeoutMs?: number; agent?: string; fetchDeps?: Parameters<typeof fetchFromPage>[3] } = {},
): Promise<RobotsRules> {
  const u = new URL(targetUrl);
  const robotsUrl = `${u.protocol}//${u.host}/robots.txt`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let body: string;
  try {
    const res = await fetchFromPage(robotsUrl, targetUrl, {
      signal: controller.signal,
      headers: { "User-Agent": ROBOTS_AGENT },
    }, fetchDeps);
    if (ABSENT_STATUSES.has(res.status)) return { status: "absent" };
    if (res.status >= 500) return { status: "unavailable", serverError: true };
    if (!res.ok) return { status: "unavailable" };
    body = await res.text();
    // A bot wall answers 200 with HTML, which parses to no rules and would read
    // as "nothing disallowed" — the inversion of what the site is saying.
    if (looksLikeHtml(body)) return { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  } finally {
    clearTimeout(timer);
  }

  const groups = parseRobots(body);
  const named = groupsFor(groups, agent);
  const ours = named.length ? named : groupsFor(groups, "*");
  const delay = Math.max(0, ...ours.map((g) => g.delay ?? 0));
  return {
    status: "ok",
    robotsUrl,
    rules: ours.flatMap((g) => g.rules),
    sitemaps: parseSitemapDirectives(body),
    ...(delay > 0 && { delay }),
  };
}

export type RobotsVerdict =
  | { action: 'proceed' }
  | { action: 'warn'; reason: string; rule: string | null }
  | { action: 'refuse'; reason: string };

export class RobotsRefusedError extends Error {
  readonly code = 'ROBOTS_DENIED';
}

/**
 * What a run should do with a robots result. Enforcing runs refuse a disallow
 * and an unreadable robots.txt; a user-driven run is warned and proceeds,
 * because it is the user, not the tool, who knows what they may fetch.
 */
export function robotsVerdict(
  robots: RobotsResult,
  { enforce }: { enforce: boolean },
): RobotsVerdict {
  if (robots.status === 'absent') return { action: 'proceed' };
  if (robots.status === 'unavailable') {
    return enforce ? { action: 'refuse', reason: 'robots.txt could not be read' } : { action: 'proceed' };
  }
  if (robots.allowed) return { action: 'proceed' };

  const reason = `robots.txt disallows this path (rule: "${robots.rule}")`;
  return enforce ? { action: 'refuse', reason } : { action: 'warn', reason, rule: robots.rule };
}

const MAX_DELAY_S = 30;

/** Milliseconds a site asks us to leave between two pages. */
export function crawlDelay(rules: RobotsRules): number {
  return rules.status === "ok" ? Math.min(rules.delay ?? 0, MAX_DELAY_S) * 1000 : 0;
}

/** Gives each caller its turn, so that pages read side by side still start `delayMs` apart. */
export function crawlPacer(): (site: string, delayMs: number) => Promise<void> {
  const nextTurn = new Map<string, number>();
  return async (site, delayMs) => {
    const turn = Math.max(Date.now(), nextTurn.get(site) ?? 0);
    nextTurn.set(site, turn + delayMs);
    await new Promise((resolve) => setTimeout(resolve, turn - Date.now()));
  };
}

export function evaluatePath(rules: RobotsRule[], path: string): { allowed: boolean; rule: string | null } {
  return evaluate(rules, path);
}

/** Evaluate a target against rules already fetched for its origin. */
export function checkAgainstRules(targetUrl: string, rules: RobotsRules): RobotsResult {
  const u = new URL(targetUrl);
  if (rules.status !== "ok") {
    return { status: rules.status, robotsUrl: `${u.protocol}//${u.host}/robots.txt` };
  }
  return { status: "ok", robotsUrl: rules.robotsUrl, ...evaluatePath(rules.rules, u.pathname + u.search) };
}

export function withScheme(url: string): string {
  return /^[a-z][a-z\d+.-]*:\/\//i.test(url) ? url : `https://${url}`;
}

export async function checkRobotsTxt(
  targetUrl: string,
  opts: { timeoutMs?: number; agent?: string } = {},
): Promise<RobotsResult> {
  return checkAgainstRules(targetUrl, await fetchRobotsRules(targetUrl, opts));
}

/**
 * Split discovered crawl URLs into those robots.txt allows and those it
 * doesn't, using an already-fetched rule set. Follows the same truth table as
 * robotsVerdict: an unreadable robots.txt allows everything through unless the
 * run enforces, and an absent one always does. After a server error only pages
 * the user `named` go through.
 */
export function filterAllowedUrls(
  urls: string[],
  robotsRules: RobotsRules,
  { enforce = false, named = false }: { enforce?: boolean; named?: boolean } = {},
): { allowed: string[]; disallowed: { url: string; rule: string | null }[] } {
  if (robotsRules.status === "unavailable" && (enforce || (robotsRules.serverError && !named))) {
    return { allowed: [], disallowed: urls.map((url) => ({ url, rule: null })) };
  }
  if (robotsRules.status !== "ok") return { allowed: urls, disallowed: [] };
  const allowed: string[] = [];
  const disallowed: { url: string; rule: string | null }[] = [];
  for (const url of urls) {
    let path = "/";
    try {
      const { pathname, search } = new URL(url);
      path = pathname + search;
    } catch {
      allowed.push(url);
      continue;
    }
    const decision = evaluatePath(robotsRules.rules, path);
    if (decision.allowed) allowed.push(url);
    else disallowed.push({ url, rule: decision.rule });
  }
  return { allowed, disallowed };
}

function parseRobots(text: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let lastWasAgent = false;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (field === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if (field === "allow" || field === "disallow") {
      if (!current) {
        current = { agents: ["*"], rules: [] };
        groups.push(current);
      }
      current.rules.push({ type: field, value });
      lastWasAgent = false;
    } else if (field === "crawl-delay" && current) {
      current.delay = Number(value) || 0;
    }
  }
  return groups;
}

/** `Sitemap:` directives are global, not scoped to a user-agent group. */
function parseSitemapDirectives(body: string): string[] {
  return [...body.matchAll(/^\s*sitemap:\s*(\S+)/gim)]
    .map(m => m[1].trim())
    .filter(u => /^https?:\/\//i.test(u));
}

function looksLikeHtml(body: string): boolean {
  return /^\s*(<!doctype html|<html|<head|<body)/i.test(body);
}

function groupsFor(groups: RobotsGroup[], agent: string): RobotsGroup[] {
  return groups.filter((g) => g.agents.includes(agent.toLowerCase()));
}

/** One spelling for /kengät and /keng%C3%A4t, for %2f and %2F, and for %61 and a. */
function samePath(path: string): string {
  return path
    .replace(/[^\x00-\x7F]+/g, encodeURIComponent)
    .replace(/%[0-9a-f]{2}/gi, (hex) => {
      const char = String.fromCharCode(parseInt(hex.slice(1), 16));
      return /[\w.~-]/.test(char) ? char : hex.toUpperCase();
    });
}

function evaluate(rules: RobotsRule[], path: string): { allowed: boolean; rule: string | null } {
  let best: { type: "allow" | "disallow" | null; length: number; value: string } = {
    type: null,
    length: -1,
    value: "",
  };
  for (const r of rules) {
    const pattern = samePath(r.value);
    if (!pattern || !pathMatches(samePath(path), pattern)) continue;
    if (pattern.length > best.length || (pattern.length === best.length && r.type === "allow")) best = { ...r, length: pattern.length };
  }
  if (best.type === "disallow") return { allowed: false, rule: best.value };
  return { allowed: true, rule: best.value || null };
}

function pathMatches(path: string, pattern: string): boolean {
  const anchored = pattern.endsWith("$");
  const p = anchored ? pattern.slice(0, -1) : pattern;
  const parts = p.split("*");
  let i = 0;
  for (let k = 0; k < parts.length; k++) {
    const seg = parts[k];
    if (k === 0) {
      if (!path.startsWith(seg)) return false;
      i = seg.length;
    } else {
      const found = path.indexOf(seg, i);
      if (found === -1) return false;
      i = found + seg.length;
    }
  }
  if (anchored && i !== path.length) return false;
  return true;
}

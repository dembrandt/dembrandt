/**
 * Flag-combination guards: pure predicates over parsed CLI options, so the
 * "this flag did nothing" warnings are testable without launching a browser.
 */

export interface GuardOptions {
  approve?: boolean;
  compare?: string;
  crawl?: number | null;
  depth?: number;
  sitemap?: boolean;
  colorFormat?: string;
  voice?: boolean;
  saveOutput?: boolean;
  dtcg?: boolean;
  jsonOnly?: boolean;
  designMd?: boolean;
  tailwind?: string | boolean;
  shadcn?: string | boolean;
  html?: string | boolean;
  brandGuide?: boolean;
  login?: boolean;
  dom?: boolean;
  saveStorageState?: string;
  wcag?: boolean;
  darkMode?: boolean;
  rawColors?: boolean;
  tokens?: string[];
  key?: string;
  teach?: boolean;
}

/** No formatter prints voice, so a lone --voice needs a JSON sink of its own. */
export function voiceNeedsOutputFile(opts: GuardOptions, hasApiKey: boolean): boolean {
  return !!opts.voice && !opts.saveOutput && !opts.dtcg && !opts.jsonOnly && !hasApiKey;
}

/** Explicit paths are the page list, so discovery flags passed alongside them never run. */
export function ignoredDiscoveryWarning(opts: GuardOptions, paths: string[] | undefined): string | null {
  const count = paths?.length ?? 0;
  if (!count || readsOnlyStructure(opts)) return null;
  const ignored = [opts.crawl && "--crawl", opts.sitemap && "--sitemap"].filter(Boolean) as string[];
  if (!ignored.length) return null;
  const verb = ignored.length > 1 ? "are" : "is";
  return `! ${ignored.join(" and ")} ${verb} ignored when paths are listed: extracting the ${count} given path${count === 1 ? "" : "s"}. Drop the paths to discover pages instead.`;
}

export function depthWarning(opts: GuardOptions): string | null {
  return opts.depth !== undefined && (!readsOnlyStructure(opts) || opts.sitemap)
    ? "! --depth has no effect here: it works with --dom alone, without export flags or --sitemap."
    : null;
}

/** --color-format shapes the terminal column only; every export path keeps its own encoding. */
export function colorFormatWarning(opts: GuardOptions): string | null {
  if (!opts.colorFormat || opts.colorFormat === "hex") return null;
  const unaffected = [
    opts.jsonOnly && "--json-only",
    opts.saveOutput && "--save-output",
    opts.dtcg && "--dtcg",
    opts.designMd && "--design-md",
    opts.tailwind && "--tailwind",
    opts.shadcn && "--shadcn",
    opts.html && "--html",
    opts.brandGuide && "--brand-guide",
  ].filter(Boolean) as string[];
  if (!unaffected.length) return null;
  return `! --color-format=${opts.colorFormat} applies to terminal output only; ${unaffected.join(", ")} ${unaffected.length > 1 ? "are" : "is"} unaffected. JSON carries hex, rgb, lch and oklch for every colour.`;
}

export function approveWarning(opts: GuardOptions): string | null {
  return opts.approve && !opts.compare ? "! --approve has no effect without --compare <file>." : null;
}

export function saveStorageStateWarning(opts: GuardOptions): string | null {
  return opts.saveStorageState && !opts.login
    ? "! --save-storage-state has no effect without --login."
    : null;
}

export function loginMultiPageWarning(opts: GuardOptions, paths: string[] | undefined): string | null {
  if (!opts.login) return null;
  const multi = !!opts.crawl || !!opts.sitemap || (paths?.length ?? 0) > 0;
  if (!multi) return null;
  return "! --login applies to the first page only; for a crawl, --save-storage-state then re-run with --cookie-file.";
}

/** --dom alone reads the structure and skips the design. Any flag that needs the design brings the whole run back. */
export function readsOnlyStructure(opts: GuardOptions): boolean {
  return !!opts.dom && !(["jsonOnly", "saveOutput", "dtcg", "designMd", "tailwind", "shadcn", "html", "brandGuide", "compare", "tokens",
    "voice", "wcag", "darkMode", "rawColors", "key", "teach"] as const).some((flag) => opts[flag]);
}

export function domMultiPageWarning(opts: GuardOptions, paths: string[] | undefined): string | null {
  if (!opts.dom || readsOnlyStructure(opts)) return null;
  const multi = !!opts.crawl || !!opts.sitemap || (paths?.length ?? 0) > 0;
  return multi ? "! --dom saves the first page only; the other pages of a crawl, a sitemap or extra paths get no snapshot." : null;
}

/** --login waits for Enter on stdin; without a terminal it can only ever time out on the sign-in page. */
export function loginNeedsTtyError(opts: GuardOptions, stdinIsTty: boolean): string | null {
  if (!opts.login || stdinIsTty) return null;
  return "--login needs an interactive terminal: stdin is not a TTY, so nobody can press Enter and no session would be saved. Run it in a terminal once with --save-storage-state, then reuse the file with --cookie-file.";
}

/** A key that cannot travel in a header fails the sync after the whole run, and the error would print it. */
export function apiKeyError(key: string | undefined): string | null {
  if (!key || /^[\x21-\x7e]+$/.test(key)) return null;
  return "--key is not an API key: it contains spaces, line breaks or non-ASCII characters. Paste only the dmb_ key from dembrandt.com/app/api-keys.";
}

/** Every applicable warning, in emit order. */
export function guardWarnings(opts: GuardOptions, paths: string[] | undefined): string[] {
  return [
    approveWarning(opts),
    ignoredDiscoveryWarning(opts, paths),
    depthWarning(opts),
    colorFormatWarning(opts),
    saveStorageStateWarning(opts),
    loginMultiPageWarning(opts, paths),
    domMultiPageWarning(opts, paths),
  ].filter((w): w is string => w !== null);
}

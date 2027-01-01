#!/usr/bin/env node

/**
 * Dembrandt MCP Server
 *
 * Extract design tokens from any live website. Works with Claude Code, Cursor,
 * Windsurf, and any MCP-compatible client.
 *
 * Install:
 *   claude mcp add --transport stdio dembrandt -- npx -y dembrandt mcp
 */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { loadBrowserEngines, PlaywrightMissingError, connectCdp } from "./lib/browser.js";
import { extractBranding } from "./lib/extractors/index.js";
import { redirectedOffSite } from "./lib/discovery.js";
import { computeDrift } from "./lib/drift.js";
import { computeFindings } from "./lib/findings.js";
import { stripAssetBytes } from "./lib/mcp/assets.js";
import { generateHtmlReport } from "./lib/formatters/html.js";
import { toDtcgTokens } from "./lib/formatters/dtcg.js";
import { validateTokensObject } from "./lib/dtcg/validate.js";
import { contrastRatio, isLargeScale, wcagVerdict } from "./lib/colors.js";
import { generateDesignMd } from "./lib/formatters/markdown.js";
import { generateTailwindTheme } from "./lib/formatters/tailwind.js";
import { generateShadcnRegistryItem, generateShadcnTheme } from "./lib/formatters/shadcn.js";
import { mergeResults } from "./lib/merger.js";
import { additionalPages, cookieFilePolicyError, crawledPageOptions, discoveryBudget, extractOptions, isMultiPage, launchArgs } from "./lib/mcp/options.js";
import type { Extraction, ExtractionRequest } from "./lib/mcp/options.js";
import type { BrandingResult } from "./lib/types.js";
import type { ZodType } from "zod";
import { JobQueue, jobStatusView, resolveExtraction } from "./lib/mcp/jobs.js";
import { colorView } from "./lib/mcp/color-view.js";
import { missingFromRun, pageStructure } from "./lib/mcp/page-structure.js";
import { MAX_TOKEN_DOCS, tokenCheck } from "./lib/mcp/token-check.js";
import { fromPage, leftOut, notReached, withWarnings } from "./lib/mcp/warnings.js";
import { attachDom, takeDom } from "./lib/dom/sidecar.js";
import { isThisMachine, refusedHop, refusedTarget } from "./lib/public-fetch.js";
import type { ToolAnnotations, ToolCallback } from "@modelcontextprotocol/server";
import type { ZodObject, ZodRawShape } from "zod";
import { failedNavigation } from "./lib/extractors/failed-navigation.js";
import { CERTIFICATE_HINT, guardApplies, guardLaunch, guardReason, PROXY_HINT, startGuardProxy, type GuardProxy } from "./lib/guard-proxy.js";
import { checkRobotsTxt, fetchRobotsRules, filterAllowedUrls, robotsAgentFor, robotsVerdict, withScheme } from "./lib/robots.js";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

/**
 * @modelcontextprotocol/server and zod are regular dependencies since 0.23.1 —
 * they were optional peers before, which broke the documented npx install
 * (npx never installs optional peers, and the suggested `npm i` remedy cannot
 * reach the npx cache tree). The deferred import stays as a backstop so a
 * broken install surfaces a clear instruction instead of a raw
 * ERR_MODULE_NOT_FOUND at module load.
 */
class McpDepsMissingError extends Error {
  constructor() {
    super("MCP server dependencies not installed, run: npm i @modelcontextprotocol/server zod");
    this.name = "McpDepsMissingError";
  }
}

async function loadMcpDeps() {
  try {
    const [mcp, stdio, zod] = await Promise.all([
      import("@modelcontextprotocol/server"),
      import("@modelcontextprotocol/server/stdio"),
      import("zod"),
    ]);
    return { McpServer: mcp.McpServer, StdioServerTransport: stdio.StdioServerTransport, z: zod.z };
  } catch {
    throw new McpDepsMissingError();
  }
}

// extractBranding expects a spinner — stub it for MCP context
const nullSpinner = {
  text: "",
  start(msg) { this.text = msg; return this; },
  stop() { return this; },
  succeed(_msg) { return this; },
  fail(_msg) { return this; },
  warn(_msg) { return this; },
  info(_msg) { return this; },
};

/**
 * Run extraction with error handling suitable for MCP responses.
 * Returns { ok, data?, error? } so tool handlers never throw.
 */
async function runExtraction(url: string, options: ExtractionRequest = {}) {
  url = withScheme(url);
  const refused = await refusedTarget(url);
  if (refused) return { ok: false, error: refused };

  // Checked before the fetch, and before the browser: an enforcing run has to be
  // able to not make the request, and the warning is only honest if it precedes it.
  const enforceRobots = process.env.DEMBRANDT_ENFORCE_ROBOTS === "1";
  // Only the group matching the User-Agent we actually send applies to us.
  const robotsAgent = robotsAgentFor(options.userAgent);
  const entryRobots = await checkRobotsTxt(url, { agent: robotsAgent }).catch(() => null);
  const verdict = entryRobots
    ? robotsVerdict(entryRobots, { enforce: enforceRobots })
    : { action: "proceed" as const };

  if (verdict.action === "refuse") {
    return { ok: false, error: `${verdict.reason}. Skipping ${url} (DEMBRANDT_ENFORCE_ROBOTS=1).` };
  }

  let browser;
  let chromium;
  try {
    ({ chromium } = await loadBrowserEngines());
  } catch (err) {
    if (err instanceof PlaywrightMissingError) return { ok: false, error: err.message };
    throw err;
  }
  const pwVersion = createRequire(import.meta.url)("playwright-core/package.json").version;
  const cdpEndpoint = process.env.BROWSER_CDP_ENDPOINT;
  let guard: GuardProxy | null = null;
  let proxyHint = "";
  try {
    if (guardApplies()) {
      const local = await isThisMachine(url);
      guard = await startGuardProxy({ local });
      if (!local) proxyHint = ` ${PROXY_HINT}.`;
    }
  } catch (err) {
    return { ok: false, error: `The check for private addresses could not start: it needs to listen on 127.0.0.1. ${err.message}` };
  }
  try {
    const walled = guard && guardLaunch(guard);
    browser = cdpEndpoint
      ? await connectCdp(chromium, cdpEndpoint)
      : await chromium.launch({ headless: true, args: [...launchArgs(options.noSandbox), ...(walled?.args ?? [])], ...(walled && { proxy: walled.proxy }) });
  } catch (err) {
    await guard?.close();
    if (cdpEndpoint) return { ok: false, error: `Could not connect to BROWSER_CDP_ENDPOINT.\n\n${err.message}` };
    const sandboxHint = options.noSandbox
      ? ""
      : "\n\nIn a container or CI sandbox, retry with noSandbox: true.";
    return {
      ok: false,
      error: `Browser launch failed. Install the matching browser: npx playwright@${pwVersion} install chromium${sandboxHint}\n\n${err.message}`,
    };
  }

  try {
    const first: Extraction = await extractBranding(url, nullSpinner, browser, {
      ...extractOptions(options, version),
      discoverLinks: discoveryBudget(options),
    });

    if (verdict.action === "warn" && first.meta) {
      first.meta.robotsWarnings = [`robots.txt disallows ${url} (rule: "${verdict.rule}")`];
    }

    const landedRefused = await refusedHop(first.url, url);
    if (landedRefused) return { ok: false, error: `The page redirected to ${first.url}. ${landedRefused}` };

    const reportRefused = () => notReached(first, guard?.refused ?? []);

    if (!isMultiPage(options)) {
      reportRefused();
      delete first._discoveredLinks;
      return { ok: true, data: first };
    }

    let extraUrls: string[] = [];
    for (const u of await additionalPages(first, url, options)) {
      const refusal = await refusedHop(u, url);
      if (refusal) leftOut(first, u, refusal);
      else extraUrls.push(u);
    }
    delete first._discoveredLinks;

    if (extraUrls.length > 0) {
      const robotsRules = await fetchRobotsRules(first.url, { agent: robotsAgent });
      const { allowed, disallowed } = filterAllowedUrls(extraUrls, robotsRules, { enforce: enforceRobots });
      if (disallowed.length > 0) {
        extraUrls = allowed;
        if (first.meta) {
          first.meta.robotsWarnings = [
            ...(first.meta.robotsWarnings || []),
            `robots.txt disallowed ${disallowed.length} discovered page(s): ${disallowed.map((d) => d.url).join(", ")}`,
          ];
        }
      }
    }

    const results = [first];
    for (const pageUrl of extraUrls) {
      await new Promise((r) => setTimeout(r, 1500 + Math.random() * 1500));
      try {
        const pageResult: Extraction = await extractBranding(pageUrl, nullSpinner, browser, crawledPageOptions(options, version, url));
        const refusal = await refusedHop(pageResult.url, url);
        if (refusal || redirectedOffSite(pageResult.url, pageUrl, first.url)) {
          leftOut(first, pageUrl, refusal ?? `it redirected to ${new URL(pageResult.url).host}`);
          continue;
        }
        delete pageResult._discoveredLinks;
        results.push(fromPage(pageResult));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        leftOut(first, pageUrl, guardReason(guard, failedNavigation(err), msg) ?? msg.split("\n")[0]);
      }
    }

    reportRefused();
    if (results.length === 1) return { ok: true, data: first };
    const merged = mergeResults(results);
    const dom = takeDom(first);
    if (dom) attachDom(merged, dom);
    return { ok: true, data: merged };
  } catch (err) {
    const msg = err.message || String(err);
    const known = guardReason(guard, failedNavigation(err), msg);
    if (known) return { ok: false, error: known };
    if (msg.includes("timeout") || msg.includes("Timeout")) {
      return { ok: false, error: `Extraction timed out for ${url}. Try with slow: true for heavy SPAs.${proxyHint}` };
    }
    if (msg.includes("net::ERR_NAME_NOT_RESOLVED")) {
      return { ok: false, error: `Could not resolve ${url}. Check the URL.` };
    }
    if (msg.includes("net::ERR_CERT_AUTHORITY_INVALID")) {
      return { ok: false, error: `The browser does not trust the certificate of ${url}. ${CERTIFICATE_HINT}` };
    }
    if (msg.includes("net::ERR_CONNECTION_REFUSED")) {
      return { ok: false, error: `Connection refused by ${url}.` };
    }
    return { ok: false, error: `Extraction failed for ${url}: ${msg}` };
  } finally {
    await browser.close().catch(() => {});
    await guard?.close();
  }
}

function jsonResult(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(stripAssetBytes(data)) }] };
}

function errorResult(message: string) {
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

const jobQueue = new JobQueue<Extraction>({ run: runExtraction });
const cleanupTimer = setInterval(() => jobQueue.cleanup(), 600_000);
cleanupTimer.unref();

// ── Helpers ────────────────────────────────────────────────────────────

/**
 * Wrapper for extraction tools.
 * Async by default: enqueues and returns a job_id immediately.
 * Pass sync: true to block and return the result directly.
 */
function toolHandler(pick, extraOptions = {}) {
  return async (params) => {
    const { url, job_id, sync, ...rest } = params;
    const opts = { ...rest, ...extraOptions };
    const view = (data: Extraction) => withWarnings(pick(data, opts), data);

    if (job_id && url) return errorResult("Pass url to open a page or job_id to read a completed run, not both.");
    if (job_id) {
      const source = resolveExtraction<Extraction>(undefined, job_id, "url", jobQueue);
      if (!source.ok) return errorResult(source.error);
      const missing = missingFromRun(source.value, opts);
      return missing ? errorResult(missing) : jsonResult(view(source.value));
    }
    if (!url) return errorResult("Pass url to open a page, or the job_id of a completed run to read from it.");

    const refused = cookieFilePolicyError(opts);
    if (refused) return errorResult(refused);

    if (sync) {
      const result = await runExtraction(url, opts);
      if (!result.ok) return errorResult(result.error);
      return jsonResult(view(result.data));
    }

    const jobId = jobQueue.enqueue(url, opts, view);
    return jsonResult({ job_id: jobId, status: "queued" });
  };
}

// ── Server entry ───────────────────────────────────────────────────────

const INSTRUCTIONS = [
  "Dembrandt measures the design of a live web page in a real browser. One run answers every get_ tool, so open each page once.",
  "1. Start with get_design_tokens, or with get_page_structure when you also need the layout. It returns a job_id.",
  "2. Wait with get_job_status and wait_seconds: 50 until the status is completed. A run takes 15 to 40 seconds.",
  "3. Pass that job_id to the other tools: get_color_palette, get_typography and the other get_ tools read one section, get_findings, check_tokens and compute_drift judge it, export_ and generate_ tools return file contents for you to write.",
  "Dark colors, mobile colors, contrast and page structure are measured only when the run asks for them: set darkMode, mobile or wcag, or start with get_page_structure. Never repeat these on a job_id that was run without them.",
  "Read warnings in an answer: they name what could not be read, which is not the same as a page without it.",
  "A whole extraction is large. Read the section you need instead of include_result: true.",
].join("\n");

const READS_PAGE = { readOnlyHint: true, openWorldHint: true };
const READS_LOCAL = { readOnlyHint: true, openWorldHint: false };

interface ContrastPair {
  foreground: string;
  background: string;
  fontSizePx?: number;
  fontWeight?: number;
  label?: string;
}

interface GradedPair extends ContrastPair {
  ratio?: number;
  large?: boolean;
  requiredAA?: number;
  passAA?: boolean;
  passAAA?: boolean;
  error?: string;
}

type McpDeps = Awaited<ReturnType<typeof loadMcpDeps>>;

async function main() {
  let McpServer: McpDeps["McpServer"];
  let StdioServerTransport: McpDeps["StdioServerTransport"];
  let z: McpDeps["z"];
  try {
    ({ McpServer, StdioServerTransport, z } = await loadMcpDeps());
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  // stdout is the JSON-RPC stream. Anything a dependency prints would corrupt
  // it, so silence console for the process once. Per-call save/restore is not
  // an option: two concurrent extractions would restore each other's handlers.
  console.log = () => {};
  console.warn = () => {};
  console.error = () => {};

  const server = new McpServer({ name: "dembrandt", version }, { instructions: INSTRUCTIONS });
  const tool = <S extends ZodRawShape>(name: string, description: string, shape: S, annotations: ToolAnnotations, handler: ToolCallback<ZodObject<S>>) =>
    server.registerTool(name, { description, inputSchema: z.object(shape), annotations }, handler);

  // ── Shared params ──────────────────────────────────────────────────────

  const REUSE = " Pass the job_id of an earlier run to read this without opening a browser. Pass url to start a new run: it returns a job_id for get_job_status and the other tools.";
  const url = z.string().optional().describe("Website URL (e.g. example.com). Starts a browser run");
  const job_id = z.string().optional().describe("Completed run to read instead of url. Browser and crawl options do not apply");
  const slow = z.boolean().optional().default(false).describe("3x timeouts for heavy SPAs");
  const sync = z.boolean().optional().default(false).describe("Wait for the result instead of returning a job_id. The run cannot be reused");
  const mobile = z.boolean().optional().default(false).describe("Also read the colors of a mobile viewport. Type, spacing and the rest stay desktop");
  const darkMode = z.boolean().optional().default(false).describe("Also read the dark theme: adds its colors, buttons and links, and takes the semantic roles from it. Type and spacing stay light");
  const cookie = z.string().optional().describe('Cookie string for authenticated pages, e.g. "session=abc; token=xyz"');
  const cookieFile = z.string().optional().describe("Path to a cookie export (JSON, Playwright storageState or cookies.txt). Refused unless the server config allows it; prefer cookie");
  const basicAuth = z.string().optional().describe('HTTP Basic credentials as "user:password", for the requested site only');
  const header = z.union([z.string(), z.array(z.string())]).optional().describe('Extra HTTP header for the requested site only, e.g. "Authorization: Bearer eyJ...", or a list of them');
  const userAgent = z.string().optional().describe("Custom user agent string");
  const noSandbox = z.boolean().optional().default(false).describe("Needed in Docker and most CI containers");
  const pages = z.number().int().min(1).max(20).optional().default(1).describe("Merge up to N pages, found from links. Stronger tokens than one page, and slower");
  const paths = z.array(z.string()).max(20).optional().describe('Extra paths to merge, e.g. ["/pricing", "/docs"]. Overrides page discovery');
  const sitemap = z.boolean().optional().default(false).describe("Find the pages from sitemap.xml. Takes up to 20 unless pages caps it");

  const crawlParams = { pages, paths, sitemap };
  const browserParams = { slow, mobile, darkMode, cookie, cookieFile, basicAuth, header, userAgent, noSandbox };

  // ── Extraction tools ───────────────────────────────────────────────────

  tool(
    "get_design_tokens",
    "Extract the full design system from a live website: colors with semantic roles and CSS variables, type scale, spacing, radii, borders, shadows, component styles, breakpoints, logo, favicons, frameworks and icon systems. The best first call: every other get_ tool except get_page_structure reads one section of the same run. The whole result is large." + REUSE,
    {
      url, job_id, sync, ...browserParams, ...crawlParams,
      wcag: z.boolean().optional().default(false).describe("Measure WCAG contrast of the rendered text"),
    },
    READS_PAGE,
    toolHandler((d) => d),
  );

  tool(
    "get_color_palette",
    "Colors of a live website: semantic roles (primary, secondary, accent, background, text) and the palette ranked by use, each with its confidence and the CSS variables that name it, in hex, RGB, LCH and OKLCH. Counts what it leaves out; full: true returns everything." + REUSE,
    {
      url, job_id, sync, ...browserParams, ...crawlParams,
      full: z.boolean().optional().default(false).describe("Also return every CSS variable, the counts per landmark and the raw detections. Several times larger"),
      wcag: z.boolean().optional().default(false).describe("Measure WCAG contrast of the rendered text"),
    },
    READS_PAGE,
    toolHandler((d, asked) => colorView(d, asked.full)),
  );

  tool(
    "get_typography",
    "Typography of a live website: font families with fallbacks, the type scale by context (heading, body, text, button, link, caption) with sizes, weights, line heights and letter spacing, and font sources. body marks the dominant reading text." + REUSE,
    { url, job_id, sync, ...browserParams, ...crawlParams },
    READS_PAGE,
    toolHandler((d) => ({ url: d.url, typography: d.typography })),
  );

  tool(
    "get_component_styles",
    "Component styles of a live website: buttons, inputs, links, badges, cards, navigation (header, sidebar, footer), tabs, accordions and icon buttons, each with the change measured on hover, and on focus and press for buttons and links (focus for inputs). A state is null when nothing changes and missing when it could not be measured." + REUSE,
    { url, job_id, sync, ...browserParams, ...crawlParams },
    READS_PAGE,
    toolHandler((d) => ({ url: d.url, components: d.components })),
  );

  tool(
    "get_surfaces",
    "Surface styles of a live website: border radii by element (buttons, cards, inputs, modals), border patterns, and box shadows by elevation." + REUSE,
    { url, job_id, sync, ...browserParams, ...crawlParams },
    READS_PAGE,
    toolHandler((d) => ({
      url: d.url,
      borderRadius: d.borderRadius,
      borders: d.borders,
      shadows: d.shadows,
    })),
  );

  tool(
    "get_spacing",
    "Spacing system of a live website: margin and padding values by frequency in px and rem, and the detected grid (4px, 8px or custom)." + REUSE,
    { url, job_id, sync, ...browserParams, ...crawlParams },
    READS_PAGE,
    toolHandler((d) => ({ url: d.url, spacing: d.spacing })),
  );

  tool(
    "get_motion",
    "Motion of a live website: durations and easings with their use per component, named keyframes, hover patterns, and gradients." + REUSE,
    { url, job_id, sync, ...browserParams, ...crawlParams },
    READS_PAGE,
    toolHandler((d) => ({ url: d.url, motion: d.motion, gradients: d.gradients })),
  );

  tool(
    "get_brand_identity",
    "Brand identity of a live website: site name, logo with size and safe zone, favicons and share images, the frameworks and libraries that build the UI, icon systems, and breakpoints." + REUSE,
    { url, job_id, sync, ...browserParams, ...crawlParams },
    READS_PAGE,
    toolHandler((d) => ({
      url: d.url,
      siteName: d.siteName,
      logo: d.logo,
      favicons: d.favicons,
      frameworks: d.frameworks,
      iconSystem: d.iconSystem,
      breakpoints: d.breakpoints,
    })),
  );

  tool(
    "get_page_structure",
    "Read the structure of one live page as YAML, the same dom.yaml the CLI writes with --dom: one element per line in page order, with links, images, icons, labels and roles. Wrappers are folded away and alike siblings become one line with their count. Use it to rebuild a layout; styles come from get_design_tokens. The structure is always the requested page's: pages, paths and sitemap only widen the tokens the job carries. The YAML is in the dom field: pass sync: true to get it directly, or read the job with get_job_status and include_result: true. A page past 80,000 characters is cut at a line end, or mid-line when one line runs past half that, and returns truncated: true with fullChars." + REUSE,
    { url, job_id, sync, ...browserParams, ...crawlParams },
    READS_PAGE,
    toolHandler(pageStructure, { dom: true }),
  );

  // ── Drift & report tools (synchronous, no browser) ─────────────────────

  // zod 4: z.record needs explicit key + value types; z.record(z.any()) treats
  // the lone arg as the KEY and leaves value undefined, which crashes tools/list.
  const anyExtraction = z
    .record(z.string(), z.any())
    .optional()
    .describe("A dembrandt extraction object. Omit it and pass job_id instead to read a completed extraction straight out of the job queue, which avoids sending the whole extraction back through the model.");
  const extract = anyExtraction as unknown as ZodType<BrandingResult | undefined>;
  const completedRuns = jobQueue as Pick<JobQueue<BrandingResult>, "get">;
  const sourceJob = z
    .string()
    .optional()
    .describe("job_id of a completed extraction to read instead of passing result inline");

  tool(
    "compute_drift",
    "Compare two dembrandt extractions and return a design-drift report: a 0-100 score (0 = identical), a stable/drift verdict, per-category scores, and the list of changed/added/removed tokens (colors, typography, spacing, radius, shadows). Pure and synchronous, no browser. Takes either an inline extraction or the job_id of a completed one. Use it to check whether generated or updated UI has drifted from a brand baseline.",
    {
      baseline: extract,
      candidate: extract,
      baselineJobId: sourceJob,
      candidateJobId: sourceJob,
      failThreshold: z.number().optional().describe("Score above this yields a 'drift' verdict (default 10)"),
    },
    READS_LOCAL,
    ({ baseline, candidate, baselineJobId, candidateJobId, failThreshold }) => {
      const a = resolveExtraction(baseline, baselineJobId, "baseline", completedRuns, "baselineJobId");
      if (!a.ok) return errorResult(a.error);
      const b = resolveExtraction(candidate, candidateJobId, "candidate", completedRuns, "candidateJobId");
      if (!b.ok) return errorResult(b.error);
      const report = computeDrift(a.value, b.value, failThreshold != null ? { failThreshold } : {});
      return jsonResult(report);
    },
  );

  tool(
    "render_report",
    "Render a self-contained HTML report (inline CSS, no external resources) from a dembrandt extraction, optionally including a drift diff. Takes either an inline extraction or the job_id of a completed one. Returns the HTML as text: write it to a .html file to open offline or attach as a CI artifact.",
    {
      result: extract,
      job_id: sourceJob,
      drift: z.any().optional().describe("A drift report from compute_drift, to render the diff banner"),
    },
    READS_LOCAL,
    ({ result, job_id, drift }) => {
      const source = resolveExtraction(result, job_id, "result", completedRuns);
      if (!source.ok) return errorResult(source.error);
      const html = generateHtmlReport(source.value, { drift: drift ?? undefined });
      return { content: [{ type: "text", text: html }] };
    },
  );

  tool(
    "get_findings",
    "Lint a dembrandt extraction for design-system quality issues: WCAG contrast failures, inconsistency (near-duplicate colors, off-scale spacing values, radius sprawl), and duplication. Returns findings with severity (error/warn), category, and a human-readable message, plus summary counts. Pure and synchronous, no browser. Takes either an inline extraction or the job_id of a completed one. Complements compute_drift: drift asks 'did it change', findings asks 'is it good'.",
    { result: extract, job_id: sourceJob },
    READS_LOCAL,
    ({ result, job_id }) => {
      const source = resolveExtraction(result, job_id, "result", completedRuns);
      return source.ok ? jsonResult(withWarnings(computeFindings(source.value), source.value)) : errorResult(source.error);
    },
  );

  tool(
    "export_dtcg",
    "Convert a dembrandt extraction to W3C Design Tokens (DTCG) format: color, typography, spacing, radius, border, and shadow tokens with $type/$value structure and dembrandt provenance under $extensions. Pure and synchronous, no browser. Takes either an inline extraction or the job_id of a completed one. Use it to hand tokens to Style Dictionary, Figma token plugins, or any DTCG-compatible pipeline.",
    { result: extract, job_id: sourceJob },
    READS_LOCAL,
    ({ result, job_id }) => {
      const source = resolveExtraction(result, job_id, "result", completedRuns);
      return source.ok ? jsonResult(toDtcgTokens(source.value)) : errorResult(source.error);
    },
  );

  tool(
    "generate_design_md",
    "Render a DESIGN.md brand guide (markdown) from a dembrandt extraction: colors, typography, spacing, surfaces, and components as a human-readable design reference. Pure and synchronous, no browser. Takes either an inline extraction or the job_id of a completed one. Write the output to DESIGN.md in a project so agents and developers build UI against the extracted brand.",
    { result: extract, job_id: sourceJob },
    READS_LOCAL,
    ({ result, job_id }) => {
      const source = resolveExtraction(result, job_id, "result", completedRuns);
      if (!source.ok) return errorResult(source.error);
      return { content: [{ type: "text", text: generateDesignMd(source.value, { version }) }] };
    },
  );

  tool(
    "export_tailwind",
    "Render a Tailwind v4 @theme CSS block from a dembrandt extraction: colors, typography, spacing, radii and shadows as custom properties, observed values only, with nothing invented. Pure and synchronous, no browser. Takes either an inline extraction or the job_id of a completed one. Write the output to a project's CSS entry point so Tailwind utilities resolve to the measured brand.",
    { result: extract, job_id: sourceJob },
    READS_LOCAL,
    ({ result, job_id }) => {
      const source = resolveExtraction(result, job_id, "result", completedRuns);
      if (!source.ok) return errorResult(source.error);
      return { content: [{ type: "text", text: generateTailwindTheme(source.value, { version }) }] };
    },
  );

  tool(
    "export_shadcn",
    "Render a shadcn/ui theme from a dembrandt extraction: the :root block, a .dark block when the run was made with darkMode and the page has a dark theme, and the @theme inline mapping Tailwind v4 needs. A slot is written only where the page supplied a value, and the rest are named in the file header and left at shadcn's own defaults, so no slot is filled with an invented value that reads as measured. Set format to registry for a JSON file that `npx shadcn add ./theme.json` installs. Pure and synchronous, no browser. Takes either an inline extraction or the job_id of a completed one.",
    { result: extract, job_id: sourceJob, format: z.enum(["css", "registry"]).optional().describe("css (default) or registry, the JSON that npx shadcn add installs") },
    READS_LOCAL,
    ({ result, job_id, format }) => {
      const source = resolveExtraction(result, job_id, "result", completedRuns);
      if (!source.ok) return errorResult(source.error);
      return { content: [{ type: "text", text: (format === "registry" ? generateShadcnRegistryItem : generateShadcnTheme)(source.value, { version }) }] };
    },
  );

  tool(
    "validate_dtcg",
    "Validate a W3C Design Tokens (DTCG) document against the 2025.10 spec: token types, colour objects and their component ranges, dimensions, references, and property-level $ref pointers. Returns valid plus the list of errors with the path each one sits at. Pure and synchronous, no browser. Use it after writing or editing a token file, including one this server produced, so a hand edit cannot quietly break the document.",
    { tokens: z.record(z.string(), z.any()).describe("The DTCG token document to validate, as an object") },
    READS_LOCAL,
    ({ tokens }: { tokens: Record<string, unknown> }) => {
      if (!tokens || typeof tokens !== "object") return errorResult("Pass tokens: a DTCG document object.");
      return jsonResult(validateTokensObject(tokens));
    },
  );

  tool(
    "check_tokens",
    "Check a rendered page against your own design tokens: every measured colour, radius and font size that matches no token, how often it is used, and the token to replace it with when one is close enough; without one, pick the replacement yourself or extend the scale. Use it after building or changing UI, on a local dev server too, to see whether the page keeps to the token file. Takes a completed run and one or more W3C Design Tokens (DTCG) documents. Pure and synchronous, no browser. To compare two pages instead, use compute_drift.",
    {
      tokens: z.union([z.record(z.string(), z.any()), z.array(z.record(z.string(), z.any())).min(1).max(MAX_TOKEN_DOCS)])
        .describe("The DTCG token document as an object, or a list of them, such as light and dark"),
      result: extract,
      job_id: sourceJob,
    },
    READS_LOCAL,
    ({ tokens, result, job_id }) => {
      const source = resolveExtraction(result, job_id, "result", completedRuns);
      if (!source.ok) return errorResult(source.error);
      const report = tokenCheck(source.value, tokens);
      return "error" in report ? errorResult(report.error) : jsonResult(withWarnings(report, source.value));
    },
  );

  tool(
    "check_contrast",
    "Grade colour pairs against WCAG 2.1 contrast, at the threshold the text size earns: 18pt, or 14pt bold, is large scale and needs 3:1 where body text needs 4.5:1. Takes pairs you name, so it grades colours you are about to ship rather than only colours already on a page. Returns the ratio, the required ratio, and the AA and AAA verdicts per pair. Pure and synchronous, no browser. For pairs already rendered on a site, extract with wcag instead.",
    {
      pairs: z.array(z.object({
        foreground: z.string().describe("Text colour, hex or rgb()"),
        background: z.string().describe("Background it sits on, hex or rgb()"),
        fontSizePx: z.number().optional().describe("Rendered size in px. Without it the pair is graded as body text"),
        fontWeight: z.number().optional().describe("Numeric weight, 400 unless given"),
        label: z.string().optional().describe("Your own name for the pair, echoed back"),
      })).min(1).max(200).describe("The colour pairs to grade"),
    },
    READS_LOCAL,
    ({ pairs }: { pairs: ContrastPair[] }) => {
      const graded: GradedPair[] = pairs.map((pair) => {
        const ratio = contrastRatio(pair.foreground, pair.background);
        if (ratio == null) {
          return { ...pair, error: "Could not parse one of the colours" };
        }
        const large = isLargeScale(pair.fontSizePx ?? 16, pair.fontWeight ?? 400);
        const rounded = Math.round(ratio * 100) / 100;
        return { ...pair, ratio: rounded, ...wcagVerdict(rounded, large) };
      });
      const failures = graded.filter((g) => g.passAA === false).length;
      return jsonResult({ pairs: graded, summary: { total: graded.length, failingAA: failures } });
    },
  );

  tool(
    "check_robots",
    "Ask whether robots.txt allows extracting a URL, before spending a browser run on it. Optional: every run checks robots.txt itself and reports what it disallows under warnings. Returns the verdict, the rule that decided it, and the robots.txt status. A 404 or 410 means no robots.txt and everything is allowed; any other unreadable response is treated as a refusal. Cheap and synchronous: one HTTP request, no browser.",
    { url: z.string().describe("The URL you intend to extract") },
    READS_PAGE,
    async ({ url: target }: { url: string }) => {
      const refused = await refusedTarget(withScheme(target));
      if (refused) return errorResult(refused);
      const result = await checkRobotsTxt(withScheme(target));
      const strict = robotsVerdict(result, { enforce: true });
      const lenient = robotsVerdict(result, { enforce: false });
      return jsonResult({
        ...result,
        allowed: lenient.action === "proceed",
        allowedWhenEnforcing: strict.action === "proceed",
        reason: ("reason" in strict ? strict.reason : undefined) ?? ("reason" in lenient ? lenient.reason : undefined) ?? null,
      });
    },
  );

  // ── Job management tools ───────────────────────────────────────────────

  tool(
    "get_job_status",
    "Wait for an async extraction job and report its status (queued/running/completed/failed/cancelled). Set wait_seconds to block until the job finishes instead of polling. The result is left out by default, since a full extraction runs to hundreds of kilobytes: hand the job_id to generate_design_md, export_dtcg, get_findings or the other tools, or set include_result for the answer of the tool that started the job.",
    {
      job_id: z.string().describe("The job_id returned by an extraction tool"),
      wait_seconds: z.number().int().min(0).max(50).default(0).describe("Block up to this many seconds for the job to finish; returns as soon as it does"),
      include_result: z.boolean().default(false).describe("Include the answer of the tool that started the job. Can be large: prefer passing job_id to another tool"),
    },
    READS_LOCAL,
    async ({ job_id, wait_seconds, include_result }) => {
      const job = await jobQueue.settled(job_id, wait_seconds * 1000);
      if (!job) return errorResult(`No job found with id: ${job_id}`);
      if (job.status === "failed") return errorResult(`Job failed: ${job.error}`);
      const status = jobStatusView(job_id, job, include_result);
      return jsonResult(job.full && !include_result ? withWarnings(status, job.full) : status);
    },
  );

  tool(
    "list_jobs",
    "List all extraction jobs from this session with their status (queued/running/completed/failed/cancelled), URL, and timestamps. Completed jobs are kept for one hour.",
    {},
    READS_LOCAL,
    () => jsonResult({ jobs: jobQueue.list() }),
  );

  tool(
    "cancel_job",
    "Cancel a queued extraction job. Has no effect on jobs that are already running.",
    { job_id: z.string().describe("The job_id to cancel") },
    { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    ({ job_id }) => {
      const cancelled = jobQueue.cancel(job_id);
      return jsonResult({ job_id, cancelled });
    },
  );

  // ── Start ──────────────────────────────────────────────────────────────

  const transport = new StdioServerTransport();
  transport.onclose = () => process.exit(0);
  process.on("SIGINT", () => process.exit(0));
  process.on("SIGTERM", () => process.exit(0));
  await server.connect(transport);
}

await main();

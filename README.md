# Dembrandt.

[![npm version](https://img.shields.io/npm/v/dembrandt.svg)](https://www.npmjs.com/package/dembrandt)
[![npm downloads](https://img.shields.io/npm/dm/dembrandt.svg)](https://www.npmjs.com/package/dembrandt)
[![license](https://img.shields.io/npm/l/dembrandt.svg)](https://github.com/dembrandt/dembrandt/blob/main/LICENSE)
[![GitHub Marketplace](https://img.shields.io/badge/GitHub%20Marketplace-Drift%20Gate-2088FF?logo=githubactions&logoColor=white)](https://github.com/marketplace/actions/dembrandt-drift-gate)
[![dembrandt/dembrandt MCP server](https://glama.ai/mcp/servers/dembrandt/dembrandt/badges/score.svg)](https://glama.ai/mcp/servers/dembrandt/dembrandt)
[![GitHub Sponsors](https://img.shields.io/badge/Sponsor-me-pink?style=flat&logo=github-sponsors)](https://github.com/sponsors/dembrandt)

Extract any website's design system in one command. Enforce it in CI.

Logo, colors, typography, spacing, borders, shadows, motion, components. W3C design tokens in seconds.

![Dembrandt: Any website to design tokens](https://raw.githubusercontent.com/dembrandt/dembrandt/main/docs/images/banner.png)

## Install

```bash
npm install -g dembrandt
dembrandt dembrandt.com
```

The first run downloads the matching Chromium once, into a shared Playwright cache.
The MCP server does not: run `npx dembrandt install-browser` before its first extraction.

Or use npx without installing: `npx dembrandt dembrandt.com`.

Requires Node.js 20.10+

Or install the MCP server straight into your editor and let the agent run it:

[![Add to Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](cursor://anysphere.cursor-deeplink/mcp/install?name=dembrandt&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsImRlbWJyYW5kdCIsIm1jcCJdfQ==)
[![Install in VS Code](https://img.shields.io/badge/VS_Code-Install_Server-0098FF?style=for-the-badge&logo=visualstudiocode&logoColor=white)](https://insiders.vscode.dev/redirect/mcp/install?name=dembrandt&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22dembrandt%22%2C%22mcp%22%5D%7D)

Using an AI agent? [dembrandt-skills](https://github.com/dembrandt/dembrandt-skills) adds 46 UX and UI skills to it.

## What you get

- Colors (semantic roles with the evidence behind each pick, curated palette, every detected colour, CSS variables, gradients)
- Typography (fonts, sizes, weights, sources, font file URLs)
- Spacing (margin/padding scales)
- Borders (radius, widths, styles, colors)
- Shadows
- Motion (duration scale, easing curves, hover patterns per component type)
- Components (buttons, inputs, links, badges) with their measured hover, focus and pressed states
- Breakpoints
- Icons & frameworks

Playwright renders the page, dembrandt reads computed styles from the DOM, analyzes color usage and confidence, groups similar typography, detects spacing patterns, and returns design tokens.

## Flags

```bash
dembrandt dembrandt.com --shadcn        # shadcn/ui theme, observed slots only
dembrandt dembrandt.com --dtcg          # W3C design tokens, for Style Dictionary or Tokens Studio
dembrandt dembrandt.com --wcag          # WCAG 2.2 contrast on real DOM pairs
```

Default is formatted terminal output only. Every flag below; the detailed
reference is **[docs/usage.md](docs/usage.md)**.

**Export**

| Flag | What you get |
|---|---|
| `--dtcg` | W3C design tokens (DTCG) |
| `--design-md` | DESIGN.md for AI agents |
| `--dom` | Page structure as YAML for agents to rebuild from |
| `--tailwind [path]` | Tailwind v4 `@theme` CSS |
| `--shadcn [path]` | shadcn/ui theme, observed slots only. A `.json` path writes a file for `npx shadcn add` |
| `--html [path]` | Self-contained HTML report |
| `--brand-guide` | Brand guide PDF |
| `--json-only` | Raw JSON to stdout |
| `--save-output` | JSON to `output/<domain>/` |
| `--screenshot <path>` | Viewport screenshot |
| `--color-format <f>` | Colour notation: hex, rgb, oklch, lch, source |
| `--raw-colors` | Pre-filter colours too |

**Analysis**

| Flag | What you get |
|---|---|
| `--wcag` | Contrast grades on real DOM pairs |
| `--compare <baseline>` | Drift gate; exits 1 when tokens moved |
| `--tokens <file>` | Check rendered colours, radii and font sizes against a W3C Design Tokens file; repeat for several |
| `--max-off-token <n>` | With `--tokens`: exit 1 when more than N rendered values match no token |
| `--tokens-report <path>` | With `--tokens`: Markdown summary with a close token per off-token value, when there is one, wiki-ready |
| `--annotations <github\|azure>` | CI annotations for drift and off-token values; detected from the runner by default |
| `--approve` | Accept the current run as the new baseline |

**Coverage**

| Flag | What you get |
|---|---|
| `--crawl [n]` | Merge N pages, cross-page confidence |
| `--sitemap` | Discover pages from sitemap.xml |
| `--dark-mode` | The dark theme's tokens |
| `--mobile` | Mobile viewport |
| `--slow` | 3x timeouts for heavy sites |
| `--browser <type>` | chromium or firefox; CDP via env |
| `--no-sandbox` | For Docker and CI |

**Access**

| Flag | What you get |
|---|---|
| `--cookie <string>` | Reach pages behind a session |
| `--cookie-file <path>` | JSON cookies, Playwright storageState (incl. localStorage and the sessionStorage block `--save-storage-state` adds), or Netscape cookies.txt |
| `--basic-auth <user:pass>` | HTTP Basic for the requested site, with or without `www`, and its `https` upgrade |
| `--login` | Open a visible browser to sign in; press Enter when ready, then extract (interactive terminal only) |
| `--save-storage-state <path>` | With `--login`, save the signed-in session (cookies, localStorage, sessionStorage) to a file; reuse it later with `--cookie-file`, also in CI |
| `--header <string>` | Extra request header for the requested site only, repeat for several. Not sent by service workers, popups or WebSockets, nor in Firefox by streams, media or redirects other than the requested URL's own; Firefox also holds each response in memory |
| `--no-headed-fallback` | Never open a visible browser on a failed navigation; for batch runs |
| `--user-agent <string>` | Custom user agent |
| `--locale <string>` | Locale for the fingerprint |
| `--timezone <string>` | Timezone for the fingerprint |
| `--accept-language <s>` | Accept-Language header |
| `--screen-size <WxH>` | Reported screen resolution |
| `--stealth` | Anti-detection; authorized use only |
| `--key <string>` | Sync runs to your account |

## Catch design drift in CI

Extract a preview deployment, compare against a committed baseline, fail the job when tokens moved:

```yaml
- uses: dembrandt/dembrandt@v0.50.0
  with:
    url: https://preview.example.com
    baseline: .dembrandt/baseline.json
```

The action is on the [GitHub Marketplace](https://github.com/marketplace/actions/dembrandt-drift-gate) and annotates the PR with the drifted tokens. On any other runner the gate is just an exit code plus JSON: `dembrandt URL --compare baseline.json --json-only` exits 1 on drift and prints per-token `changes[]`. See **[docs/ci.md](docs/ci.md)** for the Action inputs, the platform-neutral gate, and the exit code table.

## Recipes

Copy a command, paste a prompt, get a result. Competitor benchmarking, WCAG audits, Figma token push, agentic design system builds. Filterable by role at **[dembrandt.com/recipes](https://www.dembrandt.com/recipes)**, with the basics in [docs/recipes.md](docs/recipes.md).

## AI Agent Integration (MCP)

Use Dembrandt as a tool in Claude Code, Cursor, Windsurf, or any MCP-compatible client. Ask your agent to "extract the color palette from dembrandt.com" and it calls Dembrandt automatically.

[![Add to Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](cursor://anysphere.cursor-deeplink/mcp/install?name=dembrandt&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsImRlbWJyYW5kdCIsIm1jcCJdfQ==)
[![Install in VS Code](https://img.shields.io/badge/VS_Code-Install_Server-0098FF?style=for-the-badge&logo=visualstudiocode&logoColor=white)](https://insiders.vscode.dev/redirect/mcp/install?name=dembrandt&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22dembrandt%22%2C%22mcp%22%5D%7D)

Per-client setup, environment variables and the full tool list: **[docs/mcp.md](docs/mcp.md)** and **[dembrandt.com/mcp](https://www.dembrandt.com/mcp)**.

```bash
claude mcp add --transport stdio dembrandt -- npx -y dembrandt mcp
```

The server is listed in the [MCP Registry](https://registry.modelcontextprotocol.io/v0/servers?search=io.github.dembrandt/dembrandt) as `io.github.dembrandt/dembrandt`, so a client that reads the registry can install it by name.

Or add to your project's `.mcp.json`:

```json
{
  "mcpServers": {
    "dembrandt": {
      "command": "npx",
      "args": ["-y", "dembrandt", "mcp"]
    }
  }
}
```

Available tools include `get_design_tokens`, `get_color_palette`, `get_typography`, `get_component_styles`, `get_surfaces`, `get_spacing`, `get_motion`, `get_brand_identity`, and `get_page_structure` (the page as YAML, as `--dom` writes it), plus pure analysis tools (`compute_drift`, `get_findings`, `export_dtcg`, `export_tailwind`, `export_shadcn`, `check_tokens`, `validate_dtcg`, `check_contrast`, `check_robots`, `generate_design_md`, `render_report`) and job-control tools. One run answers every extraction tool: pass its `job_id` instead of the URL.

Extraction tools accept `slow`, `mobile`, `darkMode`, `cookie`, `cookieFile`, `basicAuth` and `header` (for authenticated pages), `userAgent`, and `noSandbox` (Docker and most CI containers). `cookieFile` reads a local file, so the server accepts it only when its config sets `DEMBRANDT_MCP_ALLOW_COOKIE_FILE=1`. Interactive `--login` stays CLI-only. Set `pages` above 1 to crawl and merge several pages, which produces a markedly stronger token set than one page; `paths` names them explicitly and `sitemap` discovers them from sitemap.xml.

Extraction returns a `job_id`. Wait on it with `get_job_status` and `wait_seconds`, then hand that same id to the pure tools instead of passing the extraction back as an argument. The status leaves the extraction out, since it runs to hundreds of kilobytes; `include_result: true` returns it:

```
get_design_tokens(url: "example.com", pages: 5)  ->  job_id
get_job_status(job_id, wait_seconds: 50)         ->  completed
get_findings(job_id)                             ->  contrast and consistency issues
export_dtcg(job_id)                              ->  W3C design tokens
```

Pair with **[dembrandt-skills](https://github.com/dembrandt/dembrandt-skills)** to give your agent UX intelligence on top of extracted tokens: hierarchy, accessibility, interaction states, and a full 6-stage design pipeline orchestrator.

```bash
npx skills add dembrandt/dembrandt-skills
```

## Dembrandt App (Beta)

Load extractions, track token drift, and compare snapshots. **[dembrandt.com/app](https://www.dembrandt.com/app)**

* **Automatic drift tracking from CI.** Generate an API key at [dembrandt.com/app/api-keys](https://www.dembrandt.com/app/api-keys), then pass `--key` to the CLI. Every run uploads a snapshot to your account and scores it against the previous one for that domain. Wire into GitHub Actions or any CI runner and every deploy records itself.
* **Pin a baseline.** Mark any snapshot as your reference. Every subsequent extraction is automatically scored against it.
* **Visual diff.** Color swatches, before/after values, delta scores per category: colors, typography, spacing, radius, shadows.
* **Snapshot timeline.** Proportional timeline per domain, scrub across any date range from days to years.
* **Compare side by side.** Load multiple extractions into one view: two releases, two sites, or two surfaces.
* **Copy tokens.** Paste values straight into Copilot, Claude, or Cursor.
* **No login required for local use.** Data stays in the browser. Sign in with GitHub to enable cloud sync.

## Limitations

- Dark mode requires `--dark-mode` flag (not automatically detected)
- Hover and focus states come from real interaction on a sample of elements; states that need a pointer path or a timer are missed
- Canvas/WebGL-rendered sites cannot be analyzed (no DOM to read)
- JavaScript-heavy sites require hydration time (8s initial + 4s stabilization)
- Some dynamically-loaded content may be missed
- Default viewport is 1920x1080 (use `--mobile` for 390x844 mobile viewport)

## Intended Use

Dembrandt reads publicly available CSS and computed styles from website DOMs for documentation, learning, and analysis of design systems you own or have permission to analyze.

Only run Dembrandt against sites whose Terms of Service permit automated access, or against your own properties. Do not use extracted material to reproduce third-party brand identities, logos, or trademarks. Respect robots.txt, rate limits, and copyright.

Dembrandt does not host, redistribute, or claim rights to any third-party brand assets.

## Sponsors

<!-- sponsors -->
<!-- Backer ($25+) names, Partner ($150+) and Lead sponsor ($500+) logos appear here. -->

**Lead sponsor**

<a href="https://byteful.com/?utm_source=github&utm_medium=github-sponsor&utm_campaign=dembrandt">
  <img src="https://raw.githubusercontent.com/dembrandt/dembrandt/main/docs/images/sponsors/byteful.svg" alt="Byteful" height="48">
</a>

Byteful supplies ethical residential, mobile, ISP, and datacenter proxies, plus scraping and AI automation tools.<br>
Use code `DEMBRANDT10` for 10% off residential proxies.
<!-- sponsors -->

<sub>Your logo here: [Lead sponsor](https://github.com/sponsors/dembrandt/sponsorships?tier_id=625365) puts your logo and one line first in this section, and your logo on dembrandt.com.</sub>

## Documentation

- [docs/usage.md](docs/usage.md): every flag, multi-page extraction, browser selection, CDP, DTCG, DESIGN.md, Tailwind theme, WCAG, motion, brand guide PDF
- [docs/ci.md](docs/ci.md): GitHub Action, drift gate, exit codes
- [docs/mcp.md](docs/mcp.md): MCP server install per client, environment, tools
- [docs/recipes.md](docs/recipes.md): copy-paste workflows
- [docs/FLAGS.md](docs/FLAGS.md): flag interactions, ignored combinations, multi-page propagation

## Contributing

Bugs, weird sites, pull requests. All welcome.

Open an [Issue](https://github.com/dembrandt/dembrandt/issues) or PR.

@thevangelist

MIT. Do whatever you want with it. Have fun. Be respectful.

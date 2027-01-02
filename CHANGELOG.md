# Changelog

## [Unreleased]

### Added
- `--depth N` with `--dom` follows links up to N clicks from the pages you name, and stays under their addresses. Ten sites fit in one command (#411)

### Changed
- `--dom` alone reads only the page structure and skips the design. On 46 pages of many kinds the median went from 20 seconds to 5. Add an export flag, such as `--design-md`, to read both (#411)
- `--dom` with extra paths, `--crawl` or `--sitemap` writes a file for each page. Before, only the first page was saved (#411)
- `--dom --mobile` alone reads the structure at phone width, into `dom.mobile.yaml`. Before, `--mobile` changed only the colours (#411)
- A site sees who came. The browser adds `Dembrandt/<version> (+https://www.dembrandt.com/bot)` to its User-Agent, and no longer hides that it is automated. All 46 pages we tried still opened. `--stealth` hides both, and `--user-agent` sets your own (#412)

### Fixed
- A subdomain named without `https://`, as in `dembrandt example.com docs.example.com`, is read as a host. It was read as a path. The same holds for `paths` in the MCP server (#411)
- A site can refuse Dembrandt by name in robots.txt. A rule for `User-agent: Dembrandt` had no effect unless the run sent that name (#412)
- robots.txt rules cover paths with letters such as ä, and the query string of a page you name or a sitemap lists. Both were missed (#412)
- A crawl waits as long as `Crawl-delay` asks, up to 30 seconds, and reads only the pages you named when robots.txt answers with a server error (#412)

## [0.50.0] - 2026-12-29

The colours, text and parts a page really uses.

### Added
- Buttons, inputs, links and badges show how they look on hover, and where it applies on focus and press, measured on a real element (#367)
- The parts a page is built from: cards, header, side menu and footer (#382), and sections, tabs, accordions and icon buttons (#394). They are in the JSON, DESIGN.md, the terminal and the HTML report
- `--design-md` describes cards, navigation, button states, motion and voice, and keeps the colours, fields, links and badges that were measured. It follows DESIGN.md spec 0.5.0 (#382, #386)
- A page that says it is an error page is marked in `meta.errorPage` and the run warns about it (#391)

### Changed
- The primary is the colour of the main button when the first pick is on no button, not in the logo and not named as the brand. That includes black, white and pale buttons (#387, #395)
- A crawl takes the primary its pages share when the homepage stands alone (#387, #400)
- Exports name body text, headings, spacing, radius, breakpoints and shadows by what the page uses most, not by the first or smallest value (#364, #397)
- A site that answers with a block page we recognise is an error, `PAGE_BLOCKED` with exit 2. It was returned as the site's design (#368)
- The token check suggests a token only when it is a close replacement (#365)
- The MCP server moves to version 2 of the official SDK, and an install brings 22 packages instead of 112. All 23 tools keep their names and parameters (#369)

### Fixed
- Our clicks on banners and menus no longer send a site's forms, and most scripts that put empty or prefilled fields in an address are stopped. A field a script sends in the background can still go out (#374, #388, #392, #402)
- Contrast, voice, links and screenshots are taken before menus are opened (#371, #372)
- Colours inside a site's own web components are found (#389, #398)
- Colours a page only documents, and rows of decorative dots, no longer count as the brand's (#391, #393)
- The DTCG export writes oklab, oklch and space separated rgb as measured. They came out black (#378)
- Line heights, menu links and buttons are read from the words in them (#385, #387)
- Headers on phones, headers of several bars, and plain footers are found (#383, #384, #389)
- A header icon that opens GitHub is no longer the site logo (#376)
- Borders, breakpoints, easings and the site name match the page (#379)
- Hover colours are found on pages that open with a long menu (#363)
- Every robots.txt group that applies to us is read (#374)
- Scores and badges in the HTML report are readable in the light theme (#375)
- Installing on Node 20 no longer warns or fails with engine-strict (#396)

### Security
- A page can no longer stall a run with one very long style value, and the brand guide PDF opens only Google Fonts (#366)

### Upgrading
- **Take your baselines again.** Many values move on sites that did not change, so a `--compare` gate can fail once. Run `--compare <baseline> --approve`, or regenerate the baseline.
- **Node 20.10 or newer is required.** Older versions already crashed at start.
- A pipeline that passed on a block page now fails with exit 2.
- In the token file, `text-body` and the other plain names hold the most used style, so their values can change.
- An MCP call to an unknown tool returns a protocol error instead of a tool result, and the server stops when its client closes the input.
- Schema 1.51.1. Fields were added and none removed. dembrandt.com and stripe.com: drift score 1 against 0.49.0, threshold 10.

## [0.49.0] - 2026-12-17

Catch off-brand AI pages before your customers do.

### Added
- The MCP extraction tools take the `job_id` of a completed run, so an agent reads colours, type, spacing and structure from one page load. Calls with `url` work as before (#352)
- MCP tool `check_tokens` checks a page against your own design tokens: the rendered colours, radii and font sizes that match no token, with the nearest token for each (#354)
- The MCP server works behind a proxy with a user name and password, from `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY`. The CLI does the same on Linux (#361)

### Security
- Every connection the MCP server's browser opens is checked, not only the page address: redirects, frames, images, sockets and WebRTC cannot reach a private address. Not covered: a browser given with `BROWSER_CDP_ENDPOINT`, and a SOCKS proxy on Linux. An HTTP proxy looks each name up again itself (#353, #361)
- The repository pins cross-spawn 7.1.2, which fixes command injection on Windows. An install resolves this itself (#341)

### Fixed
- A small local page is read in seconds. A page with one button went from 144 to 13 seconds (#355)
- `--dark-mode --shadcn` writes the theme under `.dark`. It was written under `:root`, where it replaced the light theme (#357)
- `--shadcn` and `export_shadcn` write a theme that survives a theme editor: a translucent colour is written as it shows on the page, `--radius` is never a pill or a circle, and background and text are left out together when their contrast is under 3:1 (#362)
- `--dom` keeps the address of every link in a menu, and lists up to 12 links instead of 4 (#356)
- `--design-md` output is checked against DESIGN.md spec 0.5. The output does not change. Thanks to @hzjanuary (#359)
- `--tokens` reads colours given as components in their own colour space, and names the colour tokens it cannot read (#354)

### Upgrading
- **MCP on a Mac or Windows network that needs a proxy:** set `HTTPS_PROXY` in the server's config. The system proxy setting is no longer used.
- `get_color_palette` returns the roles and the ranked palette. Pass `full: true` for the CSS variables and the rest.
- In a `.dark` theme, the border, input, ring, muted and radius values still come from the light theme. Check them by hand.
- A shadcn theme written again can have other `--radius`, border and muted values, and can lack background and text. The file header names what was left out.
- A public page whose first large block appears after ten seconds takes about 14 seconds longer.
- Schema 1.30.1, no field changes. dembrandt.com and stripe.com: no value changed against 0.48.0.

## [0.48.0] - 2026-12-15

Safer under an agent, and the primary colour holds.

### Security
- The MCP server refuses a target that is not http or https, or that resolves to a private, link-local or cloud metadata address. The check runs again on where the page landed, on every crawled page and in `check_robots`. A host that does not resolve is refused, not let through. Loopback stays open for local development; `DEMBRANDT_ALLOW_PRIVATE_FETCH=1` in the server config opens the rest (#347)
- robots.txt is fetched through the same guard, so a redirect cannot send that request to a private host (#347)
- Hover text from a page is cut to printable ASCII before it reaches any output, and the HTML report drops CSS values that carry `url(` (#347)
- The repository pins patched versions of hono, @hono/node-server, body-parser, ip-address, qs, brace-expansion, source-map-js and minimatch, which clears eight dependency alerts. An install resolves these itself and already gets the patched versions or newer (#348)

### Removed
- `--ai` does nothing. It is still accepted, so scripts that pass it keep running, and it prints a notice. The primary colour is elected as without it (#349)
- `--compare` takes only a local baseline file. A baseline id is refused (#349)

### Fixed
- A sprite logo is kept as the mark it shows, not the whole sheet: `logo.dataUri` is a PNG of the rendered box (#338)
- An input's focus state is read by focusing the field, so error-state rules and unresolved `var()` values no longer pose as focus (#335)
- A host that does not resolve exits 2, not as a retryable timeout (#334)
- `dom.yaml` quotes a lone `=`, so YAML 1.1 readers parse it (#336)
- MCP `check_robots` accepts a bare domain, like the extraction tools (#333)

### Added
- `colors.occurrences[].slot` names the landmark a colour is painted in: dialog, nav, header, footer, aside, main or body (#337)

### Upgrading
Schema 1.30.0. Single-page runs drift 0 against 0.47.0 on dembrandt.com and stripe.com. `colors.semantic.primary` is unchanged on 144 of 145 labelled sites; the one that moved now matches its label. `colors.occurrences` has a row per slot, so a per-colour total is the sum over its rows.

## [0.47.0] - 2026-12-10

Agents read a page's structure over MCP, and runs a quarter the size.

### Added
- MCP tool `get_page_structure` returns what `--dom` writes: the page as YAML, one element per line. It takes the extraction parameters; with `pages`, `paths` or `sitemap` the structure stays the requested page's and only the tokens widen. A structure past 80,000 characters is cut at a line end, or mid-line when one line runs past half that, and returns `truncated: true` with `fullChars` (#329)

### Fixed
- A run inlines its logo's bytes once. Before, each place the same logo file appeared on the page carried another copy: a page that drew one 68 KB sprite six times wrote a 501 KB run, which now writes 138 KB. `logoInstances[]` keep their `url` (#332)

### Upgrading
Schema 1.26.0. `logoInstances[].dataUri` is gone for logos fetched from a url; no formatter, the App or a skill read it. Single-page runs drift 0 against 0.46.0 on dembrandt.com and stripe.com.

## [0.46.0] - 2026-12-09

Two security fixes, and crawls that merge only the site's own pages.

### Fixed
- The MCP server reads `cookieFile` only when its config sets `DEMBRANDT_MCP_ALLOW_COOKIE_FILE=1`. Before, an agent could point it at any file on the machine. A call with `cookieFile` is refused before a browser starts; `cookie` still works without the setting (#331)
- A failed `BROWSER_CDP_ENDPOINT` connection no longer prints the endpoint's user, password, path or token. Errors show `<BROWSER_CDP_ENDPOINT>` instead (#325)
- The MCP server connects through `BROWSER_CDP_ENDPOINT` when it is set. Before, it listed the setting and launched its own browser (#325)
- A crawled page that redirects off the site, such as a link into a signed-in area that lands on a sign-in provider, is left out of the merged tokens and `meta.crawl.pages`. Subdomains and parent domains still count as the site. The CLI says which path it skipped (#327)
- A crawl, from a sitemap or from a page's links, skips avif, ico, webm, txt, md, xml, json, csv, rss, atom and css files. A slug ending in .js stays in (#322)
- Counts in the run output take the singular at one: 1 breakpoint, 1 style, +1 color (#328)

### Added
- `components.inputs.*[]` carry `types`, every input type that shares the entry's style, merged across a crawl. `specificType` is unchanged. The terminal, HTML report and DESIGN.md list them (#314)

### Upgrading
Schema 1.25.0. Single-page runs drift 0 against 0.45.1 on dembrandt.com and stripe.com. A crawl that reached an off-site page moves: dembrandt.com with `--crawl 5` scores drift 49 (threshold 10), the sign-in page's colours removed and primary unchanged. Accept once with `--compare <baseline> --approve`, or regenerate the baseline. An MCP config that passes `cookieFile` needs `DEMBRANDT_MCP_ALLOW_COOKIE_FILE=1` in its `env`.

## [0.45.1] - 2026-12-07

`--dom` tells you where it saved, at the end of the run.

### Fixed
- `--dom` names `output/<domain>/dom.yaml` at the end of the run with the other saved files. Before, the path printed first and scrolled away behind the results (#326)

## [0.45.0] - 2026-12-06

The page itself, not just its look.

### Added
- `--dom` writes `output/<domain>/dom.yaml` beside the run: the page as one element per line, in order, with links, images, icons, labels and roles. Wrappers fold away, alike siblings become one line with their count, a link that wraps a whole card says `click=card`, and the head adds viewport, colour schemes, canonical, languages and schema types. The file opens with `format: 1`; a page past 6,000 elements says `truncated: true` (#324)

Runs without `--dom` do not change: drift 0 against 0.44.0.

## [0.44.0] - 2026-12-03

A page can no longer reach your machine or network through the files it names.

### Fixed
- Logo, favicon, PDF logo and sitemap files a public page names are fetched from public addresses only, checked on every redirect. Before, a page could point them at localhost, the local network or a cloud metadata address, and the bytes reached the output. A page on a local IP, `localhost` or a `.localhost` name may still name private hosts; an intranet page reached by name needs `DEMBRANDT_ALLOW_PRIVATE_FETCH=1` (#307)
- The PDF logo is inlined only when the response is an image, or a generic type with an image file name, up to 2 MB. Before, any body was inlined as PNG (#307)
- Logo bytes served without an image content type are no longer inlined (#307)
- The session file `--save-storage-state` writes is readable by its owner only (#307)

### Upgrading
Schema 1.24.0, no field changes. dembrandt.com and stripe.com drift 0 against 0.43.0. A logo served without an image type, or from a private address named by a public page, can be missing where 0.43.0 had one.

## [0.43.0] - 2026-11-28

Agents get the button and the headline face a page leads with.

### Fixed
- A call to action painted with a gradient is read as filled and recorded as `backgroundImage`, instead of looking transparent and losing to the next solid button. On one measured page the primary button moves from a tier button's #853BCE at 6px to the real call to action, a gradient from #B301B3 to #381DBD at 8px. Underline strips, glows parked outside the button, gradient text and transparent gradients do not count (#313)
- A family set on a visible h1 stays in `typography.styles` however few elements use it, instead of falling under the 2% usage floor. A hidden or off-screen h1, and large non-heading text, do not get this exemption (#313)
- DESIGN.md gives a dark site a dark theme: surface and on-surface come from the extracted background and text, and on-surface falls back to a contrasting palette colour when the text is missing or unreadable. This applies to `--design-md` and the MCP `generate_design_md` tool (#311)

### Upgrading
Schema 1.23.0 adds `components.buttons[].states.default.backgroundImage`. dembrandt.com and stripe.com drift 0 against 0.42.0. DESIGN.md surface and on-surface change on sites whose background is not the palette's lightest colour, light sites included.

## [0.42.0] - 2026-11-27

Credentials stay on the site they were given for.

### Fixed
- `--header` and `--basic-auth` reach the requested site only, with or without `www`, and its `https` upgrade. 0.41.0 sent them to every host the page loaded from, and a crawl could carry them, and `--cookie`, to a page on another site. `meta.sessionWarnings` names the host when a redirect, script or crawl leaves the site (#306)
- Animated pages no longer run both readiness waits to their 8s and 4s caps. `meta.readiness` records each wait and how it ended (#304)
- A pasted `--key` with spaces or line breaks exits 2 before the browser starts, without echoing the value (#302)
- Terminal output prints pills as 9999px, keeps a translucent colour's alpha and drops padded zero shadows. JSON and exports are unchanged (#303)
- Extracted pages no longer get clipboard access (#308)

### Upgrading
Node 20 or newer. 0.38.0, 0.40.2 and 0.41.0 already failed to start on Node 18; the stated minimum now matches. Schema 1.22.0 adds `meta.readiness`. dembrandt.com and stripe.com drift 0 against 0.41.0. Service workers, popups and WebSockets no longer carry `--header`; in Firefox neither do streams, media and redirects other than the requested URL's own.

## [0.41.0] - 2026-11-19

The primary is the colour the main button actually shows.

### Fixed
- A button whose colour is painted on a pseudo-element now sets the primary, instead of frequent link text winning. A link or role=button of button size counts as a call to action without a button class, and a transparent button reads its `::before` or `::after` fill. On a 175-site corpus the primary moves on 9 sites, 8 of them to a colour labelled as the brand's; accuracy 101 to 102 of 141 (#300)
- `--dark-mode` reads a theme that switches some time after the colour-scheme change, instead of reporting its light version. The dark pass waits up to 3s for the page surface to change (#300)

### Upgrading
Schema 1.21.0, no field changes. A drift baseline can move on the primary role once: dembrandt.com drifts 24 against threshold 10. `--compare <baseline> --approve` once clears it. With `--dark-mode`, a site without a dark theme takes up to 3s longer.

## [0.40.2] - 2026-11-19

An agent can wait on an extraction without pulling it into its context.

### Changed
- `get_job_status` returns the status only. It used to return the whole extraction once a job completed, 70 to 250 KB pulled into an agent's context on an ordinary poll. `wait_seconds` (up to 50) blocks until the job finishes, so one call replaces a polling loop. `include_result: true` returns the raw extraction as before (#298)

### Fixed
- `npm audit` in a project that installs dembrandt no longer reports a high-severity advisory: zod moves from 4.6.5 to 4.6.7 (#296)
- A control height that is zero, negative or not a number no longer reaches the HTML report, DESIGN.md or the terminal (#293)

### Upgrading
Output contract unchanged. An MCP client that read the extraction from `get_job_status` passes `include_result: true`, or hands the `job_id` to the export tools.

## [0.40.1] - 2026-11-18

The first run after upgrading prints valid JSON again.

### Fixed
- 0.40.0 moves playwright-core from 1.63 to 1.64, so the first run after upgrading downloads a new Chromium. Its progress went to stdout, and that one `--json-only` or `--dtcg` run emitted invalid JSON. Install messages and progress now go to stderr (#292)

### Upgrading
Output contract unchanged.

## [0.40.0] - 2026-11-18

Controls carry their real size, and sprite logos render.

### Added
- Buttons and inputs carry `box`: rendered height with box-sizing, line-height, min-height and the height derived from line-height, padding and border, so a set control height is told apart from a derived one. Single-line controls only (#285)

### Changed
- A button whose padding or font size differs from another's is its own variant instead of collapsing into it, on a page and across a crawl (#285)

### Fixed
- An inline SVG logo drawn from a sprite (`<use>` pointing at a symbol elsewhere on the page) now carries that symbol in `logo.markup` and `logo.dataUri`; both rendered empty before. Thanks @gruessi (#290)

### Upgrading
Schema 1.20.0. `box` is additive. Button variant counts can rise, and a sprite-logo site reports a changed logo once in drift. Drift on dembrandt.com against 0.39.2: 0.

## [0.39.2] - 2026-10-11

Radii named without the word radius match again.

### Fixed
- 0.39.1 matched radii only against tokens whose name says radius, rounded or corner, so a file naming them `shape.md` or `border.sm` lost every radius match. Unnamed dimensions now stand in for a kind that has no tokens of its own, never for one that has (#274)

### Upgrading
Output contract unchanged.

## [0.39.1] - 2026-10-11

Two findings from the first pipeline run of the token check.

### Fixed
- `--tokens` matched font sizes against radius tokens when the file had no font-size tokens. Dimension tokens now carry a kind from their type or name: font sizes match only font-size tokens, radii only radius tokens, and the report counts the tokens of each kind and says when there are none (#273)
- `--login` with a piped stdin fell through to the sign-in page and saved nothing. It now exits 2 before the browser opens and names the reuse path: sign in once in a terminal with `--save-storage-state`, then `--cookie-file` (#273)

### Upgrading
Output contract unchanged. `tokenConformance.categories.*` gains `tokens` and `tokenConformance.tokens` splits dimensions into `radius`, `fontSize` and `dimension`; both additive, nothing else reads them.

## [0.39.0] - 2026-10-11

The run shows its evidence, and it reaches the pages behind a sign-in.

### Added
- `colors.semanticEvidence.primary` records how the primary was decided: `elected` with the rule, reason, declaring tokens and runners-up, or `refused` with the candidates that lost. The terminal, the HTML report and DESIGN.md say which (#261)
- `colors.occurrences` counts every colour per paint (fill, text, border) with summed fill area and the declaring custom property; summed across a crawl (#263, #267)
- `meta.context` records the browser context the main pass was measured under; drift warns when two snapshots differ in a rendering dial. `--header` repeats (#262)
- A crawl tags every merged value with `pageCount` and `scope` (site, section, page) and carries `coverage`: a 0-100 agreement score, per-family means and the page-local outliers. Terminal and HTML show it (#264)
- `--cookie-file` (JSON cookies, Playwright storageState with a sessionStorage block of our own, Netscape cookies.txt), `--basic-auth`, and `--login` with `--save-storage-state` for a one-off sign-in whose session later runs and CI reuse; `meta.sessionWarnings` reports a lapsed or rejected session (#265)
- `--tokens` checks every rendered colour, radius and font size against a W3C Design Tokens file; `--max-off-token` gates on the count, `--tokens-report` writes a plain-table Markdown page, `--annotations github|azure` prints CI log commands for off-token values and drift (#270)
- `--no-headed-fallback` keeps a failed navigation from opening a visible browser, for batch runs (#269)
- The HTML report states the share of the page a framework renders (#258)
- Drift compares `frameworks` and `iconSystem` as a `tech` category: a technology added or removed, or a major version, raises the score; a minor or patch version is listed only. Skipped unless both snapshots are 1.18.0 or later from the same CLI version (#259)
- `colors.cssVariables` entries carry `scope` (`root` or `body`) and the map is complete: alias tokens and dark-mode values keep their names, and `palette.tokens` names every colour merged into an entry (#260)
- The MCP server is published to the MCP Registry with each release (#268)

### Fixed
- Off-grid spacing findings never fired because sizes arrive as strings; DTCG and DESIGN.md read letter spacing from the field the extractor writes; DESIGN.md names heading tokens by level; the HTML report keeps role labels, grades contrast by text size and draws inputs from their default state; a button bordered on one side is kept; the palette `role` is read after the usage cap (#267)
- A dark-mode pass that refused a primary no longer overwrites the light pass's evidence; a crawl's evidence follows the page that supplied the value; a typography style counts a page once however many contexts carry it (#267)

### Changed
- Playwright 1.63.0, eslint 10.10.0, typescript-eslint 8.70.0 (#266)

### Upgrading
Output contract 1.18.0 to 1.19.0, additive. Measured against a same-day 0.38.0 control over 175 corpus sites: 158 identical, three primaries moved, two of them bot walls and one a site that moves between control days too. The palette `role` of a colour seen under three times reads `supporting` where it read `accent`; drift weights the two differently, so a baseline from 0.38.0 may score a small move on such colours once. Nothing else in the drift engine reads the new fields. Primary accuracy on the 141-site labelled corpus: 106 correct on 0.39.0 against 105 on a same-day 0.38.0 control.

## [0.38.0] - 2026-10-03

Detection now names what builds the page, with versions.

### Added
- `frameworks` names what builds the UI: JS and meta frameworks, CSS frameworks, component libraries, web components, CSS-in-JS and site builders. Entries carry `category`, a `version` where the page states one, and `coverage`, the share of the page under that framework's mount points (#256)
- `iconSystem` entries carry `version`, and more icon sets are named
- The terminal and the HTML report show the versions

### Changed
- Every run installs an inert React devtools hook before the page loads and reads the script and stylesheet responses the page fetched, capped at 4 MB a file and 40 MB a page. Versions come from what the page states: a global, a licence banner, a constant that survives minification, the renderer's hook
- A match on weak evidence alone is reported with medium confidence, and `evidence` quotes the marker that matched
- The generic `SVG Icons` entry is reported only when no icon set was named
- Across crawled pages the more confident reading of a framework is kept, with any version another page stated

### Fixed
- Consent dismissal could click a link to another origin and carry the run to a different site. It no longer clicks such a link
- A frame that never answers no longer hangs consent dismissal

### Upgrading
Output contract 1.17.0 to 1.18.0, additive. Baseline churn on `dembrandt.com` against 0.37.0: stable 0, and the drift engine reads neither field. A consumer that compares `frameworks` or `iconSystem` names across snapshots will see them differ once: more is named, and `SVG Icons` drops out where a set was named.

## [0.37.0] - 2026-09-29

What the page declares now reaches the output: token names, font families, a monochrome primary.

### Fixed
- `typography.sources.customFonts` names families. The extractor collected @font-face families and never returned them, so the field fell back to fetched file names. When cross-origin stylesheets hide the rules it lists the families set on text that document.fonts reports as loaded. `selfHostedFonts` keeps the file names and `sources.fontDisplay` is emitted for the first time (#240)
- A site whose every button is black or white elected no primary while accents of equal count sat in the palette. Black and white CTA fills are counted apart, never compete with a chromatic candidate, and become the primary only when nothing chromatic was elected and two or more buttons share the fill (#245)
- A crawl's merged palette kept the most counted shade of a cluster and could drop the homepage primary while `semantic.primary` still named it. The elected primary stays canonical for its cluster (#238)
- Headless UI was reported on any Tailwind site with three or more accessible toggles. Detection matches only the markers the library emits (#236)

### Added
- Palette entries carry `tokens`: the custom property names that declare that exact colour. Tokens are read from html and body, gated on the value being a colour rather than on the property name, and color-mix() values resolve, so shadcn-style semantic tokens and page-builder palettes count as provenance (#237)

### Changed
- README export flags are ordered by how people reach for them: token and agent formats first, framework themes, then reports and raw output (#241)

### Upgrading
Output contract 1.16.0 to 1.17.0, additive. Baseline churn on `dembrandt.com` against 0.36.0: stable 0. `semantic.primary` moves on sites that theme through unprefixed tokens and on monochrome sites that previously reported none; a baseline that recorded a null primary there drifts on that role once. Re-approve with `--compare <baseline> --approve` once, or regenerate the baseline.

## [0.36.0] - 2026-09-22

What the tool reports now matches what is actually on the page.

### Fixed
- A colour was read off any element that had one, and `color` and `border-color` both resolve to `currentColor` when unset, so every wrapper reported a value it never drew. On an unstyled anchor that value is the browser's own link blue, and `rgb(0, 0, 238)` was the most frequent `semantic.primary` across a 174-site corpus. Both are read only off elements that paint text or draw a border now, so palettes come out smaller and carry fewer invisible greys (#231)
- A baseline that parsed but was not an extraction read as an empty one, so every token counted as added and the run reported total drift and exited 1, the code reserved for a real design change. A truncated download or a typo onto another JSON file now exits 2 and names what is missing (#230)
- `--compare` advertised an App baseline id in the help and both docs pages. That route's branch was deleted as dead code 86 days ago with this CLI as its only caller, so the docs describe what works today (#230)

### Added
- `meta.crawl.pages` carries the landed URL of every page merged into a crawl, in merge order. A count cannot be checked or re-read, and a merged palette is not interpretable without knowing which pages produced it (#231)
- Six MCP tools an agent could not reach before: `export_tailwind`, `export_shadcn`, `get_motion`, `validate_dtcg`, `check_contrast` and `check_robots`. `--shadcn` shipped in 0.34.0 and stayed unreachable over MCP for two releases. `darkMode` moves into the shared parameter set, and a surface-parity test now fails when a CLI flag has neither a tool, a parameter, nor a written reason for being CLI-only (#228)

### Changed
- The MCP server is typed rather than cast. All 21 tool registrations went through `(server.tool as any)`, which turned off checking across the whole surface (#228)

### Upgrading
Output contract 1.15.0 to 1.16.0. Baseline churn measured against 0.35.0 on two reference sites: `dembrandt.com` stable 0, `stripe.com` stable 5 against a threshold of 10, with six colours removed from the palette.

Palettes shrink on most sites and `semantic.primary` moves on some, because a colour the page never painted can no longer win. Re-approve with `--compare <baseline> --approve` once, or regenerate the baseline.

## [0.35.0] - 2026-09-20

Three scoring checks that were quietly returning a pass.

### Fixed
- The drift gate could not fail on a changed brand colour. The semantic map shared the palette's denominator, so a moved `primary` was divided by every stable palette entry: a real stripe.com baseline with `semantic.primary` turned magenta reported delta 49.8, scored `stable 0` and exited 0. Palette and semantic are scored apart now and the worse one stands, so a moved role reaches the threshold while the palette keeps its churn tolerance (DEM-376)
- Off-scale spacing never fired. The check compared `spacing.scaleType` to `base-8`/`base-4` while the extractor has written `8px`/`4px` since 1.14.0, so the base was always 0 and every site reported zero off-grid values. Both spellings are read through one helper now, shared with the Tailwind emitter, which had its own copy of the same regex (DEM-379)
- A colour swatch beside the hex that names it entered the palette as brand colour. The sample filter only recognised a strip of four or more equal siblings under one parent, while documentation far more often lists one swatch per row next to its value. Any page documenting a palette scored its own samples as brand evidence (DEM-253)

### Upgrading
Baseline churn measured against 0.34.2 on two reference sites, twice each: `dembrandt.com` stable 0, `stripe.com` stable 4 against a threshold of 10. No gate flips on an unchanged site.

A site whose brand colour genuinely moved will now fail a gate that passed before. That is the fix. Re-approve with `--compare <baseline> --approve` once, or regenerate the baseline.

## [0.34.2] - 2026-09-19

A colour's alpha can be an alias, the way its components already could.

### Fixed
- The DTCG validator rejected a property-level `$ref` in a colour's `alpha`, although §7.3.1 allows one and the same colour's `components` already accepted it. A token set that aliases one opacity across a palette failed validation. The reference resolves now, and the resolved value is type-checked and range-checked like a literal (#224)

## [0.34.1] - 2026-09-19

The shadcn radius was the smallest one on the page, not the one the page uses.

### Fixed
- `--shadcn` wrote `--radius: 1px` for a site whose buttons and inputs are 4px. The radius list arrives sorted by length and the emitter took the first entry, so a 31-use hairline outranked the 141-use value. It takes the highest count now (#222)
- The `--radius-sm` and `--radius-md` rungs were emitted as a bare `calc()`, so a small base produced `calc(1px - 4px)`: a negative radius the browser drops. Both are clamped with `max(0px, ...)` (#222)
- The release workflow's downstream sync read npm before the publish had propagated and failed on `ETARGET`, leaving the dembrandt-next bump PR unopened. It waits for the version to resolve first

## [0.34.0] - 2026-09-19

Three heuristics stopped deciding a whole page from a single observation.

### Fixed
- `spacing.scaleType` called a page an 8px system if any one value divided by 8, so almost every site claimed a grid it did not have. The verdict is weighted by how much of the observed spacing lands on the step, and a site reads `custom` below 60%. Two large public sites with 20% and 3% on the 8 grid both move (#218)
- `spacing.commonValues[].rem` was computed against a hardcoded 16, so the rem column was wrong on any site that sets `html { font-size }`. It reads the document's root size now (#218)
- Swatch strips, colour labels and code samples were scored as painted brand colour, so any page documenting a palette poisoned its own extraction. A run of four or more equal-size siblings with distinct opaque fills, an element whose whole text is its own colour value, and anything inside `code`/`pre`/`samp`/`kbd` are out. A row of cards shares one fill and is untouched (#218)
- The neutral-primary rescue only woke below 0.12 chroma, so brands whose real colour sat in the palette kept a grey primary. The gate is 0.20; the bar a replacement must clear is unchanged at 0.25, so a deliberately neutral identity is protected exactly as before (#218)

### Added
- `--shadcn` writes a shadcn/ui theme: the `:root` block and the `@theme inline` mapping Tailwind v4 needs. A slot is written only when the page supplied it, and the rest are named in the file header and left to shadcn's own defaults, so a theme is never padded with plausible values that read as measured. Measured over 206 extractions: background, foreground, primary, border and radius land on almost every site; popover and destructive on none. `--dark-mode` produces the `.dark` block (#217)

### Changed
- Schema 1.14.0. Values move for an unchanged site: `spacing.scaleType`, `spacing.commonValues[].rem`, `colors.palette` and `colors.semantic.primary`. No field is added or removed, and a consumer re-approves one baseline rather than four. The neutral-primary change was measured over the 29 corpus sites that can change at all: two improved, none regressed. The drift gate scores this release `stable 0` on dembrandt.com and `stable 4` on stripe.com because it does not read `scaleType`: the movement is real and the gate is blind to it (#218)

## [0.33.0] - 2026-09-13

The artifact is correct on its own.

### Fixed
- The contrast check graded every pair at 4.5:1 regardless of text size, and a pair that failed it was still labelled AA-Large. Each pair now carries the size its text actually had and is graded at the threshold WCAG 1.4.3 gives that size, through one shared verdict every surface calls (#211)
- Logotypes, disabled controls and `aria-hidden` text were reported as contrast failures, and a wrapper was counted again for text its child renders. Both are out; `[class*=logo]` no longer exempts a container merely named after the mark (#211)
- A saved HTML report loaded the audited site's logo and favicons over the network, which a `file://` origin cannot do against any site sending `Cross-Origin-Resource-Policy: same-origin` — the images simply did not appear. Assets are inlined at extraction, and one that cannot be inlined is dropped instead of left broken (#211)
- An `og:image` pointing at the site root was recorded as an image and rendered as a 24px icon (#211)
- The SVG-colour fetch had no timeout, so one stalled asset held a run for that asset's full response time. Every asset fetch is now bounded, with a budget over the phase (#211)

### Added
- Drift compares the logo, at the strongest identity both snapshots carry: inline markup, then inlined bytes, then a URL normalised of the `w`/`q`/`dpl`/`dpr`/`s` params an image optimizer rewrites on every deploy (#211)
- `wcag` pairs carry `fontSize`, `fontWeight`, `large`, `requiredAA`, `passAA` and `passAAA`. `aa`, `aaLarge` and `aaa` still ship, deprecated, and go in 2.0.0 (#211)

### Changed
- Schema 1.13.0. The same site reports different contrast numbers than it did on 0.32.2: one colour pair can now appear twice, once per size class. Measured on dembrandt.com against a 0.32.2 extraction, static pairs went 47 to 43 and AA passes 38 to 39, with no verdict reversed. The drift gate does not read `wcag`, so it scores this release `stable 0` — the movement is real and the gate is blind to it (#211)
- MCP responses replace inlined asset bytes with a marker. An agent cannot use base64 pixels and they would cost it hundreds of kilobytes of context (#211)

## [0.32.2] - 2026-09-10

The robots decision follows the page.

### Fixed
- A redirect to another origin was extracted against the entry origin's rules. The decision now runs after navigation, on the URL the run landed on: an enforcing run exits `4` there instead of keeping a result the site refused (#210)
- The crawl filter allowed every discovered page through whenever robots.txt could not be read, including under `DEMBRANDT_ENFORCE_ROBOTS=1`. It now follows the same rules as the entry check (#210)
- The MCP server matched the `*` group even when the browser announced itself, so a site could refuse it by name with no effect (#210)

## [0.32.1] - 2026-09-09

A missing robots.txt is not a refusal.

### Fixed
- `DEMBRANDT_ENFORCE_ROBOTS=1` skipped a site that has no `robots.txt` at all. A `404` or `410` means there are no rules to honour and the run proceeds; a refusal, a rate limit, a bot wall or a `5xx` is an answer we could not read and still skips (#209)

## [0.32.0] - 2026-09-08

Token accuracy fixes.

### Fixed
- Shadows were parsed by splitting the string on whitespace, so a computed shadow's leading colour was read as its `offsetX` and every multi-layer shadow was folded into one. A shared parser now reads both colour positions, `inset`, and omitted blur/spread (#200)
- Pill radii reached every output as `3.35544e+07px` and outranked the real radius scale. Normalised to `9999px`, with the counts merged when two spellings collapse (#204)
- `isFluid` tested the computed font size, already resolved to px at the capture viewport, so `clamp()` and viewport-relative ramps were never detected. Read from the authored declaration, including one level of `var()` indirection, which is how a fluid scale is normally written (#200, #205)
- Colour dominance counted elements, so many small glyphs outranked a hero fill. Painted background area is tracked alongside the count and exposed as `areaFrac` (#200)
- Typography reported the first family in the stack, which on a site with a numerals-only face is not the family that rendered the text. The first family whose `@font-face` covers Latin letters is reported instead; the skipped one stays in `fallbacks` (#205)
- A class where a rendering role qualifies "primary" (`foreground-primary`, `text-primary`) could claim `colors.semantic.primary`, last write winning (#205)
- The robots.txt check matched the `Dembrandt` group while the browser sent a plain Chrome User-Agent, so a site could allow or disallow by name with no effect. Every refusal also read as permission: an unreachable file was fail-open, and a bot wall answering 200 with HTML parsed into zero rules (#202)
- `colors._raw`, an internal scratch set, shipped in every extraction. Removed from the output and dropped at ingest, so stored snapshots stop carrying it (#203)
- Version stamps reported the renderer rather than the release that extracted, which is the release a value came from (#199)
- The compiled test suite was published inside the npm package: 172 files and 1.5 MB of a 3.4 MB install (#207)

### Added
- `code`, `pre`, `kbd` and `samp` are extracted under a `mono` context, so a mono face used only in code blocks is no longer invisible (#205)
- `DEMBRANDT_ENFORCE_ROBOTS=1` makes a disallow, or an unreadable robots.txt, skip the target with exit `4`. For scheduled jobs and server-side use, where nobody is deciding what may be fetched. The default stays advisory (#202)
- A crawl names the pages it took instead of reporting a count (#204)

### Changed
- robots.txt is read once per origin instead of up to four times per `--sitemap` run (#202)
- The Tailwind shadow ladder orders by depth (blur, offset, spread) rather than blur alone, so `--shadow-sm/md/lg/xl` can move for an unchanged site (#200)
- A DTCG shadow token's `$value` is an array when the shadow has more than one layer. A consumer reading `$value.offsetX` must branch on `Array.isArray` (#200)
- Schema 1.12.0. Measured churn against 0.31.1 is 7 and 6 against a threshold of 10 on two reference sites, the only difference being the added `mono` context, so no baseline needs re-approval

## [0.31.1] - 2026-09-02

### Fixed
- `ExtractionMeta` was missing `requestedUrl`, `contentLength`, `timeouts` and `crawl` in the TypeScript type, even though they've been in the actual JSON output since 1.9.0. A strict consumer importing `dembrandt/types` had no way to read them without a cast. Type-only change, no schema or runtime shape change (#194)

## [0.31.0] - 2026-09-02

Stability pass: colour math, hydration timing, and robots.txt coverage.

### Added
- `colors.palette` entries gain `contrastAgainst`, the observed WCAG pairs each colour was measured against, deduped by the other colour and sorted by ratio (#186)
- `meta` gains `requestedUrl`, `contentLength`, `timeouts` and `crawl` (technique, pages requested, pages found) for `--crawl`, `--sitemap` and explicit paths (#178)
- `meta` gains `robotsWarnings`. robots.txt is now checked for every page a multi-page crawl discovers, in both the CLI and the MCP server, not just the entry URL. A disallowed page is skipped and named here instead of extracted without a trace (#193)
- Typography sources gain resolved font asset and webfont stylesheet URLs (#180)

### Fixed
- WCAG contrast pairs and `contrastAgainst` now reflect the colour a viewer actually sees, alpha composited against the layers behind it, instead of the raw declared value. A translucent background or text colour was read as opaque before this (#188)
- The page-context deltaE implementation, hand duplicated because it runs inside `page.evaluate()`, carried a rounded threshold constant that put it slightly out of step with the canonical Lab conversion (#187)
- `pagesRequested` was null for `--sitemap` without `--crawl`, instead of the actual page count (#178)
- `hasRenderedContent` no longer counts a hidden or fully collapsed element as rendered content during SPA hydration checks (#179)
- A below-fold footer logo that names its own brand in alt text or filename is recognised even without a home link, without over-matching short or hyphenated domain roots (#177, #184)
- Motion durations are read before the reduced-motion freeze is applied, instead of after (#174)
- Voice collection no longer silently drops thin pages with no way to tell why (#176)

### Changed
- Dependency updates: `@modelcontextprotocol/sdk`, `tailwindcss`, `@tailwindcss/cli`, `@google/design.md` (#185)

### If you run `--crawl`, `--sitemap`, or MCP `pages` in a CI drift gate

The robots.txt fix above can shrink a merged multi-page result by one page if the target site disallows something that was previously crawled without complaint. A page a site owner has explicitly excluded is usually not representative of the general design system anyway, so this is a one-time correction, not a regression. If a committed baseline includes such a page, the next run may report drift against it. Remedy: `dembrandt URL --compare baseline.json --approve` once, or regenerate the baseline.

The WCAG contrast fix (`--wcag`) also moves values, not just adds fields: a translucent surface that previously reported a wrong, better-looking contrast ratio now reports the real one. A CI gate keyed on `--wcag` output may see new failures that reflect an existing accessibility issue this release now measures correctly.

`release:churn` against dembrandt.com and stripe.com (single-page, no `--crawl`) shows no churn past threshold from either fix.

## [0.30.0] - 2026-08-26

### Fixed
- An extraction that finds no browser binary installs the matching one and carries on, instead of failing with `browser engine not available` and naming a second command to run. Since 0.27.1 pinned `playwright-core` to an exact version, the documented `npx playwright-core install chromium` installed whatever revision the registry served, which the pinned driver could not find; before the pin the range floated to the same version and the two matched by accident. `dembrandt install-browser` still exists for anyone who would rather pay the download up front

## [0.29.0] - 2026-08-25

### Added
- MCP extraction tools take `pages`, `paths` and `sitemap`, crawling and merging several pages over the same path as the CLI. `sitemap` alone takes up to 20 pages; `pages` caps it. A page that fails to load is dropped and the merge carries the rest (#172)
- MCP extraction tools take `noSandbox` (also `DEMBRANDT_NO_SANDBOX`) for Docker and CI containers, plus `header` and `userAgent`. A launch failure names `noSandbox` as the remedy (#172)
- `compute_drift`, `get_findings`, `export_dtcg`, `generate_design_md` and `render_report` accept the `job_id` of a completed extraction in place of an inline one. They previously took the whole extraction as a tool argument, so an agent had to resend a result it had just received, which is prohibitive at real extraction sizes. An inline extraction still wins when both are given (#172)

- npm tarballs are published from CI with provenance, via npm trusted publishing (OIDC). The release workflow's publish guard now separates "already published" from a registry error and fails closed on the latter, instead of skipping the publish and reporting success (#167)

### Changed
- `--key` sync exits 3 (`SYNC_FAILED`) when the snapshot did not reach the cloud, instead of printing a warning and exiting 0. A run that was asked to record drift and did not is a failed run, and in CI the old warning scrolled past in a log nobody reads while the build stayed green. Drift (exit 1) still takes precedence, and the messages name the remedy: a size overrun suggests a page count derived from the measured payload, a 401 points at the key page (#169)
- The cloud sync payload limit is the API's to enforce. The CLI sent its own copy of the cap, so raising the server limit still needed a CLI release and lowering it produced a rejected payload the CLI could have explained up front. A 413 now carries the same page-count advice, derived from the run (#170)

### Fixed
- MCP: two concurrent extractions restored each other's console handlers, so the second job's output could land in the JSON-RPC stream. Console is silenced once per process instead (#172)
- MCP: `meta.dembrandtVersion` and the DTCG `toolVersion` were null on every extraction, because the server never passed the tool version to the extractor (#172)
- MCP: the job cleanup interval kept the event loop alive, so the process outlived its transport by minutes (#172)
- `BrandingResult._discoveredLinks` is typed `string[]`. `discoverLinks` has always returned href strings, which the crawl path feeds straight to `new URL()` (#172)
- Drift compares `colors.semantic` role by role. The engine read that map only to attach role labels to palette entries, so a changed brand primary produced no drift at all: a rebrand that promotes a colour the page already used leaves the palette set identical and reported stable (DEM-208). Changes now appear as `semantic.<role>`, and `docs/FLAGS.md` no longer describes `--ai` primary drift the engine could not see

### Changed
- Output contract at schema 1.8.0. No shape change; colour scores rise wherever a semantic role moved, so a baseline whose primary differs from the candidate's starts reporting it on upgrade. Measured churn on upgrade is 0 for dembrandt.com and stripe.com (threshold 10), because an unchanged role contributes neither penalty nor weight. One case does move without any role moving: semantic colours authored in oklch/lch previously attached no role to their palette entry at all, and now do, so those entries carry their ROLE_WEIGHT and the same palette shift scores higher than it used to. Sites that author colours in hex or rgb, which is both reference sites, are unaffected. If an existing baseline does flip your gate red, the role really did change: read it in the report and re-approve once with `--compare <baseline> --approve`

## [0.28.0] - 2026-08-13

### Added
- `--color-format=hex|rgb|lch|oklch|source` selects the notation for displayed colors. Presentational: it covers the palette, borders and every component section in the terminal, and leaves the JSON payload alone, which carries every notation regardless. `source` prints a declared token as it was authored. Export paths ignore it and the CLI says so (#155)
- `typography.styles` entries carry `count`, the number of elements rendering that exact style
- `typography.sources.filteredFamilies` lists families dropped by the usage floor
- `typography.sources.urls` lists the resolved http(s) font asset and webfont-provider stylesheet URLs seen during extraction, sorted and deduped, so a consumer can re-fetch or verify the real font files (#147)
- `--tailwind [path]` writes a Tailwind v4 `@theme` CSS file. Observed values only: no shade ramps, no interpolated scale steps, no derived states. Colors keep their semantic role or the page's own custom property name; spacing collapses to v4's `--spacing` multiplier when the page has a base-N rhythm
- `npm run tailwind:check` and a weekly `Tailwind Watch` workflow open an issue when a new Tailwind major is published, which is the only event that can invalidate the emitted theme namespaces

### Changed
- Output contract at schema 1.7.0. 1.6.0 added `typography.sources.urls`, which no consumer had to adapt to; 1.7.0 moves existing values (see Fixed)
- Merged multi-page runs sort the font URL union, so page order cannot reach the output

### Fixed
- Palette confidence has a usage floor, as spacing and radii always had. A color seen once caps at low, twice at medium, and high needs three occurrences whatever its context score. Hover and focus colors keep medium: their single occurrence is provenance, not a usage claim
- `body` ends at the 24px reading range. Non-heading text above it takes the existing `text` role, so hero copy stops landing on the body token
- A font family covering under 2% of counted text (minimum 3 elements) is dropped from `styles` and listed in `sources.filteredFamilies`, which removes faces that third-party embeds drag onto a page. dembrandt.com goes from six families to the two it uses

### Upgrading
- **Baselines churn once.** The three fixes above move colour and typography values. Measured on dembrandt.com against a 0.27.1 extraction: drift 15 against a threshold of 10. Re-approve with `--compare <baseline> --approve`, or regenerate baselines, on first run after upgrading

## [0.25.1] - 2026-07-28

### Fixed
- The main entry and the `./dtcg` and `./normalize` subpaths now declare their type definitions. `dist` already shipped the `.d.ts` files, but without a `types` condition consumers importing `dembrandt` resolved no types at all

### Changed
- `no-explicit-any` is an eslint error with an explicit allowlist of pre-existing files, and `npm run lint` runs with `--max-warnings 0`, so no new file can introduce one
- `release.yml` installs chromium before the unit suite. The consent tests drive a real page, so the v0.25.0 release job failed and skipped downstream sync
- Dependabot ignores TypeScript majors until typescript-eslint accepts them, so one blocked package no longer fails the whole group

## [0.25.0] - 2026-07-26

### Added
- Consent dismissal now sweeps child iframes and pierces open shadow roots, reaching iframe-hosted CMPs (Sourcepoint, TrustArc, Quantcast, Cookiebot) and shadow-DOM CMPs (Usercentrics, Osano, CookieYes) that the main-document pass could not (#129)

### Changed
- Framework detection anchors class-prefix selectors (`fa-`, `uk-`, `p-`, `ms-`, `q-`, `el-`) instead of substring matching, and requires real `data-radix-*` markers; removes false positives from Tailwind and unrelated utility classes (#125)
- Cloud hint is a single line with a clickable recipe link (#126)
- Dependencies upgraded: commander 15, ora 9, @types/node 26, and the GitHub Actions used by CI. `--help` grouping now uses commander's own item formatter after `Help.wrap` was removed in commander 15; rendered output is unchanged
- Dependabot groups every update into one PR per ecosystem, monthly, instead of one PR per package

### Security
- All 8 reported advisories cleared (5 high). The vulnerable packages are transitive under `@modelcontextprotocol/sdk` (hono, @hono/node-server, fast-uri, body-parser) and `onnxruntime-node` (adm-zip), both already at their latest release, so patched versions are pinned via npm `overrides` rather than by downgrading the roots. `npm audit` reports 0 vulnerabilities

### Removed
- Golden-baseline `qa.mjs` and `gold:*` harness layers; replaced by a minimal liveness smoke and `release:churn`. Accuracy ground truth lives in dembrandt-ml (#127)

## [0.24.0] - 2026-07-18

### Changed
- Drift comparison: validity warnings, scoring calibration, meta provenance (schema 1.3.0) (#123)

### Fixed
- `install-browser` installs the Playwright version matched to the resolved CLI; corrected CI docs (#124)

### Refactored
- Brand-guide: split the HTML builder from the PDF generator (#122)

## [0.23.1] - 2026-07-10

### Fixed
- MCP server: `@modelcontextprotocol/sdk` and `zod` ship as regular dependencies. As optional peers they broke the documented install — `npx -y --package dembrandt dembrandt-mcp` exited with McpDepsMissingError on every clean machine (0.21.0–0.23.0), and npx never installs optional peers (#120)

## [0.23.0] - 2026-07-10

### Changed
- Logo extraction reworked for recall and precision, measured against 103 human-judged sites: recall 0.64 -> 0.67, and known non-logos proposed cut from 11/21 to 4/21 (total proposals 206 -> 178). Concretely: header-zone selection no longer loses to cookie-dialog/modal `[class*=header]` elements; inline-`<svg>` logos wrapped in a home link are found (previously only `<img>` was); below-fold and footer logos that link home now qualify; symbol+wordmark lockups are kept as separate instances instead of collapsing to one; customer/partner-wall logos (detected structurally as a group of >=3 sizable marks in one content container) and 16-20px UI icons are no longer proposed; logos linking to a localized homepage (/en, /de) are recognized as the site's own
- Each logo instance now reports a `rect` (the painted on-screen box, correct for `object-fit`/`preserveAspectRatio` letterboxing, padding, border and transforms) alongside the existing intrinsic `width`/`height`; a `natural` field carries the asset's intrinsic size

### Added
- `lib/extractors/logo-heuristics.ts`: the pure, DOM-free logo decisions (home-link, position→context, third-party-brand detection, painted-box geometry, minimum logo size), serialized into the page so the browser runs the exact same code, with 30 unit tests
- MCP server: three pure analysis tools — `get_findings` (design-system lint: contrast, consistency, duplication), `export_dtcg` (W3C Design Tokens export), `generate_design_md` (DESIGN.md brand guide) — plus `list_jobs` for the async queue
- MCP extraction tools accept `mobile`, `cookie` (authenticated pages), and `wcag` (contrast analysis) options; `get_design_tokens` gains `darkMode`
- Official GitHub Action for the CI drift gate (DEM-151, #116)
- Flag orthogonality: multi-page propagation, wcag merge, save/dtcg split (`--save-output`), compatibility docs (#113)

### Fixed
- Removed an accidentally committed `node_modules` symlink and hardened `.gitignore` against symlinks (#119)

## [0.21.0] - 2026-06-29

### Changed
- Hidden-content reveal (open click-toggle menus/dropdowns, advance carousels, then re-scan) is now standard and on by default. Closed panels and off-screen slides hold brand colours that the static scan never sees, so this materially improves colour recall. Set `DEMBRANDT_DISABLE_REVEAL=1` to skip it, which QA baselines do to stay deterministic
- Colour extraction recovers card/section/input/badge colours previously lost to structural filtering, and lifts colours from ancestor context, footers, and carousel-revealed panels (DEM-68)

### Added
- `./findings` subpath export exposes the high-recall detected colour set for the ML pipeline, separate from the scored brand palette

### Removed
- `--menus` opt-in flag. The reveal pass it gated is now the default, so the flag is redundant

## [0.20.1] - 2026-06-26

### Added
- `--stealth` spoofs the WebGL renderer and audio fingerprint so extraction survives stricter bot detection (#100)

### Fixed
- Near-white primary and transparent secondary colours are guarded against, so washed-out or invisible picks no longer surface as brand colours (DEM-112, DEM-113, #103)
- Cloud upload targets `www.dembrandt.com` and is overridable via the `DEMBRANDT_API_URL` env var

## [0.20.0] - 2026-06-23

### Added
- `--key` pushes each extraction to your Dembrandt account and auto-scores it against the previous snapshot for that domain (#105)
- `--ai` predicts the brand primary colour with a trained ML model, replacing the heuristic when enabled (roughly 2x accuracy)
- Platform-specific colour hints: `theme-color`, `mask-icon`, and `msapplication` meta values now feed the palette (#101)

### Fixed
- SVG logo fill/stroke colours are extracted from the logo's own elements (DEM-111, #102)
- Core hardening and internal refinements across extraction (#99)

## [0.19.5] - 2026-06-14

### Fixed
- Drift comparison now ignores `confidence: "low"` radius and shadow tokens — single-use, margin-of-detection elements the extractor is unsure about that surfaced inconsistently between extractions and produced phantom drift

### Added
- The CLI run summary now reflects the active flags and explicit paths of the run (DEM-99)

## [0.19.4] - 2026-06-14

### Fixed
- Self-hosted font lists (`selfHostedFonts`, `customFonts`) are now deduped and sorted, so two extractions of the same page no longer differ by font order — eliminating phantom design drift

### Added
- `--approve` accepts the current extraction as the new baseline: with `--compare <file>`, it overwrites that local baseline and passes instead of failing. App baseline ids are read-only
- `--compare` combined with `--json-only` now attaches the full drift report (score, status, summary, per-token changes) under a `drift` key, so CI gates can render what changed from structured data instead of scraping the HTML report

## [0.17.1] - 2026-06-10

### Fixed
- Colour-valued `:root` custom properties are now captured regardless of their name, so brand tokens not named with `color`/`bg`/`text`/`brand` are no longer silently dropped
- Framework default-theme palettes exposed as `--colors-<hue>-<shade>` custom properties no longer flood the extracted CSS variables
- Status/utility-only colours (error/danger, framework warm utilities) no longer leak into the brand palette unless declared as a token or used as a recurring CTA background
- `:root` custom-property colours are treated as brand tokens: never dropped as structural, always considered for the palette, and preferred when selecting the primary colour as a bonus over usage rather than an override

## [0.12.0] - 2026-05-10

### Fixed
- Link and text colors (e.g. `#0070e0`) were incorrectly filtered out when they never appeared as background colors — chromatic text-only colors with sufficient semantic context are now retained
- Header and single-instance brand background colors were dropped on large sites where element count pushed the frequency threshold too high — high-scoring colors now bypass the count threshold
- Modern CSS color functions (`oklab`, `oklch`, `lch`, `lab`, `color()`) were leaking into the palette as unparseable strings — these are now rejected at all extraction paths including hover/focus state merging

## [0.11.0] - 2026-04-11

### Changed
- Neutralized documentation terminology
- Removed third-party brand examples from test fixtures
- Added `.claudeignore` for AI tool safety

### Removed
- Brand challenge test suite (replaced with QA baseline tests)
- Third-party brand screenshots and example outputs

## [0.3.0] - 2025-11-24

### Added
- `--slow` flag for slow-loading sites with 3x longer timeouts
- Tailwind CSS exporter (`lib/exporters.js`)
- QA test suite for visual comparison and regression detection
- GitHub Actions CI workflow for automated testing
- Border detection with confidence scoring

### Changed
- Improved terminal output with tree structure
- Enhanced retry logic for empty content
- Better SPA hydration detection
- Test suite refocused on SPA and interactive sites
- Lowered content validation threshold from 500 to 100 chars for minimal-text sites
- Clearer border style display with `(per-side)` label for shorthand values
- Shadows now sorted by confidence and usage frequency (most confident first)
- Button detection now includes outline/bordered buttons (previously skipped transparent backgrounds)

## [0.2.0] - 2025-11-22

### Added
- `--dark-mode` and `--mobile` flags
- Clickable terminal links
- Enhanced bot detection avoidance

## [0.1.0] - 2025-11-21

Initial public release

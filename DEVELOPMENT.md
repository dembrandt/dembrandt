# Development Guide

How to build, test and change dembrandt. Contribution rules are in [CONTRIBUTING.md](CONTRIBUTING.md); the architecture is in [CLAUDE.md](CLAUDE.md).

## Setup

```bash
git clone https://github.com/dembrandt/dembrandt.git
cd dembrandt
npm install
npm run install-browser
```

Requires Node.js 20.10+.

## Running

The source is TypeScript. Build, then run the compiled entry point.

```bash
npm run build
node dist/index.js <url>
node dist/index.js example.com --json-only    # JSON to stdout
node dist/index.js example.com --slow         # 3x timeouts
node dist/index.js example.com --login        # visible browser, sign in first
node dist/mcp-server.js                       # MCP server on stdio
```

## Testing

```bash
npm test               # build, then every unit and browser test in dist/test
npm run lint           # eslint, zero warnings allowed
npm run liveness       # live extraction on sites-smoke.json, as CI runs it
npm run release:churn  # published build vs local build: what moved, which tokens disappeared
```

Remove `dist/` before trusting a red local run: a test file deleted from `test/` survives in `dist/test` until the next clean build.

A test for a bug fix should fail on the old code. Stash the fix, rebuild, run the test, and see it fail before you rely on it.

## Changing extraction

- Extractors live in `lib/extractors/` and run in parallel from `extractBranding()` in `lib/extractors/index.ts`, each wrapped in `guardExtractor` so one failure degrades its section, not the run. An extractor that changes page state (focus, hover, scroll) runs after the parallel phase.
- Browser-side analysis runs inside `page.evaluate()`. Data crosses back as JSON.
- A change that moves output values for an unchanged site gets an entry in `lib/version.ts` and a `SCHEMA_VERSION` bump, even when no field is added. The synthetic fixture in `test/fixtures` pins the same version.
- Compare against the released build before opening a pull request: `--compare` a saved run of the published version on the sites the change touches, and read every value that moved.
- A new output field reaches every surface: the terminal, the HTML report, DESIGN.md, DTCG, and the MCP tools where they expose it.

## Releasing

Releases publish from CI. Publishing a GitHub release runs `release.yml`, which builds, re-runs the tests and publishes to npm through trusted publishing with provenance; no npm token exists outside that workflow.

## Support

- Issues: https://github.com/dembrandt/dembrandt/issues
- Security: see [SECURITY.md](SECURITY.md)

# Security Policy

## Supported versions

Pre-1.0. Only the latest published `0.x` release receives fixes. Upgrade before reporting.

## Reporting a vulnerability

Report privately. Do not open a public issue for a security bug.

- Preferred: GitHub private vulnerability reporting (repository **Security** tab -> **Report a vulnerability**).
- Alternative: email dembrandt@tutamail.com.

Include the version, the command or MCP call, the target URL if relevant, and a reproduction. Expect an acknowledgement within a few days.

## Threat model

dembrandt runs on the user's own machine. Three parties can be hostile, and each has a defence that a report can test against.

- **The page being extracted.** Its DOM, CSS, SVG, text and file names are attacker-controlled. Every value reaching the HTML report, the brand guide or DESIGN.md is escaped; only http(s) and `data:image` sources render; text reaching the terminal is cut to printable ASCII. Asset fetches refuse private addresses on every redirect unless the page itself is local.
- **The MCP client.** An agent can be prompt-injected by the page it reads. The server extracts only http(s) URLs and refuses a target that resolves to a link-local or private address, and withholds the result when a redirect lands on one (the browser has then already made the request) unless `DEMBRANDT_ALLOW_PRIVATE_FETCH=1` (loopback stays allowed for a local dev server); a DNS answer that changes between the check and the load is not covered. It reads a cookie file only with `DEMBRANDT_MCP_ALLOW_COOKIE_FILE=1`, and checks robots.txt before the browser starts, following its redirects only to public addresses. `noSandbox` stays a tool argument because containers need it; a hostile page would still need a Chromium renderer exploit to use it.
- **The supply chain.** Actions are pinned by commit SHA, including those the published action runs, pull request workflows hold read-only tokens, npm releases publish through OIDC with provenance, `main` and release tags can be changed only through a pull request or by an admin, which bounds what a workflow agent can push, and dependency updates wait 14 days after publication.

Out of scope: anything that needs the user to run dembrandt against a target they chose with a flag that disables a defence above, and output that is correct but unwelcome to the extracted site's owner.

## Scope

dembrandt drives a headless browser against arbitrary third-party URLs and parses their DOM, CSS, and assets. Treat all extracted output as untrusted input. In-scope reports include: sandbox or navigation escapes, code execution from crafted page content, credential or token leakage (`--key`, cookies), and path traversal in output writing. Denial of service from a hostile page (hangs, memory) is lower priority and usually handled by the existing timeouts.

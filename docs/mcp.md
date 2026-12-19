# MCP server

Dembrandt runs as a Model Context Protocol server, so an agent can call extraction and analysis as tools. It is listed in the [MCP Registry](https://registry.modelcontextprotocol.io/v0/servers?search=io.github.dembrandt/dembrandt) as `io.github.dembrandt/dembrandt`.

[![Add to Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](cursor://anysphere.cursor-deeplink/mcp/install?name=dembrandt&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsImRlbWJyYW5kdCIsIm1jcCJdfQ==)
[![Install in VS Code](https://img.shields.io/badge/VS_Code-Install_Server-0098FF?style=for-the-badge&logo=visualstudiocode&logoColor=white)](https://insiders.vscode.dev/redirect/mcp/install?name=dembrandt&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22dembrandt%22%2C%22mcp%22%5D%7D)

## Install

Claude Code:

```bash
claude mcp add --transport stdio dembrandt -- npx -y dembrandt mcp
```

Claude Desktop, Cursor, Windsurf and any client that reads a JSON config:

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

Claude Desktop: Settings, Developer, Edit Config, paste the block inside `mcpServers`, restart. Cursor and Windsurf: `.mcp.json` at the repo root. VS Code and Copilot: `.vscode/mcp.json` with the same server under `servers`.

Codex:

```bash
codex mcp add dembrandt -- npx -y dembrandt mcp
```

The server runs on the machine that runs the agent. Web agents without a local process (ChatGPT, Perplexity, Claude.ai, Lovable, Figma Make) cannot connect to it. Claude Code can also take the skills repo as a plugin, which registers this server alongside 45 UX skills: `/plugin marketplace add dembrandt/dembrandt-skills`.

## Environment

| Variable | Effect |
|---|---|
| `BROWSER_CDP_ENDPOINT` | Connect to a running Chromium over CDP instead of launching one, e.g. `http://localhost:9222`, or a hosted service's `wss://` URL. Errors show `<BROWSER_CDP_ENDPOINT>` in its place. |
| `DEMBRANDT_MCP_ALLOW_COOKIE_FILE` | Set to `1` to let tools read the `cookieFile` path an agent passes. Without it a call with `cookieFile` is refused. |

## Tools

Extraction tools: `get_design_tokens`, `get_color_palette`, `get_typography`, `get_component_styles`, `get_surfaces`, `get_spacing`, `get_motion`, `get_brand_identity`. Each accepts `slow`, `mobile`, `darkMode`, `cookie`, `cookieFile`, `basicAuth`, `header`, `userAgent`, `noSandbox`, `pages`, `paths` and `sitemap`; `get_design_tokens` and `get_color_palette` also take `wcag`. `cookieFile` reads a local file, so the server accepts it only when its config sets `DEMBRANDT_MCP_ALLOW_COOKIE_FILE=1`; otherwise the call is refused before any browser starts. A target must be http or https, and a link-local or private address is refused unless the config sets `DEMBRANDT_ALLOW_PRIVATE_FETCH=1`; a loopback dev server needs nothing when you name it yourself, and a page elsewhere cannot redirect or crawl to it. The browser runs behind a local proxy that checks every connection, so a redirect, frame or subresource cannot reach a private address either; what it refused is listed under `warnings`. A network that reaches the web only through its own proxy needs `HTTPS_PROXY` in the config, see below. A SOCKS proxy on Linux turns the check off. A browser given with `BROWSER_CDP_ENDPOINT` does not go through it. Interactive `--login` stays CLI-only.

`get_page_structure` returns what `--dom` writes: the page as YAML, one element per line in page order. It takes the same parameters. The structure is always the requested page's: `pages`, `paths` and `sitemap` only widen the tokens the job carries, as with `--dom --crawl`. The YAML is in the `dom` field of the result: pass `sync: true`, or read the job with `include_result: true`. Its `job_id` works with the pure tools like any other. A structure past 80,000 characters is cut at a line end, or mid-line when one line runs past half that, and comes back with `truncated: true` and `fullChars`.

Extraction returns a `job_id`. Wait on it with `get_job_status` (`wait_seconds` blocks until the job finishes, up to 50). Open a page once and pass its `job_id` to any other extraction tool to read that section without a browser. Page structure, contrast, the dark theme and the mobile viewport are read only when asked for: start with `get_page_structure`, or with `wcag`, `darkMode` or `mobile`. A `job_id` run without one of them is refused when you ask for it.

`get_color_palette` returns the roles and the ranked palette, and counts what it leaves out under `omitted`. Pass `full: true` for every CSS variable, the counts per landmark and the raw detections.

Extraction tools, `get_findings` and a completed `get_job_status` carry `warnings` when part of the run failed, a session was not accepted, a crawled page was left out or robots.txt disallows the page, so an empty section is not mistaken for a page without it.

The same id works with the pure tools, instead of passing the extraction back as an argument: `compute_drift`, `get_findings`, `export_dtcg`, `export_tailwind`, `export_shadcn`, `generate_design_md`, `render_report`. `check_tokens` lists the rendered colours, radii and font sizes that match none of your tokens, with the nearest token when one is close enough to replace it. `validate_dtcg` checks a token file, `check_contrast` grades colour pairs you name, and `check_robots` asks whether a page may be read. `list_jobs` and `cancel_job` manage the queue; only a queued job can be cancelled. The status leaves the extraction out; set `include_result: true` for the answer of the tool that started the job.

Behind a proxy, put `HTTPS_PROXY`, `HTTP_PROXY` and, if needed, `NO_PROXY` in the server's `env` in your MCP config. A user name and password in the URL work (`http://user:password@proxy:3128`); percent-encode special characters in them. Private addresses are still refused by name lookup on this machine; the proxy then looks the name up again itself. Robots.txt and logo files are fetched outside the browser: on Node 24 or later, add `NODE_USE_ENV_PROXY=1` to send those through the proxy too. A network with its own certificate authority needs that certificate in the system store on macOS and Windows. On Linux, add it to Chromium's NSS database with `certutil`, and name the file in `NODE_EXTRA_CA_CERTS`.

The server honours robots.txt the same way the CLI does; see [ci.md](ci.md) for `DEMBRANDT_ENFORCE_ROBOTS`.

Per-client walkthrough with screenshots: [dembrandt.com/mcp](https://www.dembrandt.com/mcp).

# Continuous integration

Extract a live URL, compare it against a baseline, fail the job when the design drifted.

- Full reference workflow: [`examples/drift-gate.yml`](../examples/drift-gate.yml)
- Flag compatibility tables: [FLAGS.md](FLAGS.md)
- Browser install and engine selection: [usage.md](usage.md#browser-selection)
- API keys for cloud snapshot sync: [dembrandt.com/app/api-keys](https://www.dembrandt.com/app/api-keys)

## GitHub Action

The official action wraps extract → compare → gate into one step: it installs a matching Chromium, runs a pinned CLI version, fails the job on drift, and renders the drifted tokens as inline annotations on the PR. This is the supported path; the sections below are for runners it does not cover.

```yaml
- uses: dembrandt/dembrandt@v0.50.0
  with:
    url: https://preview.example.com
    baseline: .dembrandt/baseline.json
```

Gating a Vercel preview needs no extra wiring: trigger on the deployment event and pass its URL:

```yaml
on:
  deployment_status:

jobs:
  drift:
    if: github.event.deployment_status.state == 'success'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: dembrandt/dembrandt@v0.50.0
        with:
          url: ${{ github.event.deployment_status.environment_url }}
          baseline: .dembrandt/baseline.json
          key: ${{ secrets.DEMBRANDT_KEY }}
```

| Input | Required | Description |
|---|---|---|
| `url` | yes | URL to extract, typically the PR's preview deployment |
| `baseline` | no | Committed baseline JSON path. Omit to extract without gating |
| `key` | no | API key for cloud snapshot sync ([dembrandt.com/app/api-keys](https://www.dembrandt.com/app/api-keys)) |
| `args` | no | Extra CLI flags, e.g. `--wcag` or `--crawl 3` |

Outputs: `report` (path to the drift/extraction JSON) and `score` (drift score, empty without a baseline). The action pins the CLI version per release, so a version-tagged gate never changes behavior under you. For a fully hand-rolled workflow (per-page PR comment, preview vs production, report artifact), see [`examples/drift-gate.yml`](../examples/drift-gate.yml).

## Running the CLI directly

Dembrandt drives a real browser, so the browser revision must match `playwright-core`.

If you are not using the Playwright container image, install the browser revision that matches `playwright-core`:

```bash
# matches the bundled playwright-core automatically
dembrandt install-browser
# on a bare Linux runner, add the system libraries too
npx playwright@$(node -p "require('playwright-core/package.json').version") install --with-deps chromium
```

A mismatched version fails with "Executable doesn't exist". The container image avoids this entirely: just match its tag (`v1.60.0`) to the `playwright-core` version.

## Drift gate

Compare an extraction against a committed baseline and fail the job on drift:

```bash
# capture a baseline once (same environment you will check against)
dembrandt https://app.example.com --json-only > baseline.json

# in CI, exits non-zero on drift; writes a report artifact
dembrandt https://app.example.com --compare baseline.json --html report.html
```

When the change is intended, accept it as the new baseline: `--approve` overwrites the local baseline file and passes instead of failing:

```bash
dembrandt https://app.example.com --compare baseline.json --approve
```

Add `--json-only` to a `--compare` run to get the drift report as machine-readable JSON under a `drift` key: `score`, `status`, `summary`, and per-token `changes[]` (each with `category`, `kind`, `before`, `after`, `delta`). A CI gate can render exactly which tokens moved (e.g. in a PR comment) from this instead of parsing the HTML report:

```bash
dembrandt https://app.example.com --compare baseline.json --json-only
```

**Any CI.** The gate is platform-neutral: it is just the exit code plus the drift JSON, so it drops into any runner:

```bash
dembrandt "$PREVIEW/checkout" --compare base.json --json-only > drift.json
# exit 1 = drift. Read drift.json (.drift.changes) and surface it however your
# platform does: a GitLab MR note, an Azure DevOps PR thread, a Jenkins status,
# a Slack message, or an auto-filed Jira/Linear ticket.
```

A ready-to-use **GitHub Actions** workflow (preview vs production, per-page PR comment with the exact tokens that changed, run summary, report artifact, host-auth bypass) is in [`examples/drift-gate.yml`](../examples/drift-gate.yml) as one full reference. The result-surfacing step (annotations, PR comment) is the only platform-specific part; the extract → compare → branch-on-exit-code core is identical on GitLab CI, Jenkins, and Azure DevOps.

## Rendered values against a token file

A drift gate compares a site with its own past. A token check asks a different question: which rendered colours, radii and font sizes are not tokens at all. Inherited library styles, inline chart colours and runtime-computed values never appear in a source scan; the browser is the only place they show.

```bash
dembrandt https://test.example.com /search /orders \
  --cookie-file session.json \
  --tokens tokens/light.json --tokens tokens/dark.json \
  --max-off-token 10 --tokens-report docs/drift/rendered.md --no-sandbox
```

Every rendered colour is matched to the nearest token by ΔE2000 (2.3 or less counts as the token); radii and font sizes match on the pixel value, and a pill radius (999px or more) matches any radius token that is itself 999px or more, or whose name ends in `full` or `pill`. The report lists each off-token value with its count. It names the nearest token only when that is a plausible replacement: within ΔE2000 15 for a colour, within 2px or 20 % for a radius or font size. More off-token values than `--max-off-token` exits 1, an unreadable token file exits 2. The same `tokenConformance` object is attached to the JSON, one per run, so a pipeline can append runs and draw a trend.

### Azure Pipelines

The runner is detected from `TF_BUILD`; `--annotations azure` forces it. Off-token values print as `##vso[task.logissue]` lines, so they appear on the run summary, and the Markdown report commits to a code wiki as is (plain tables, no HTML).

```yaml
steps:
  - script: |
      npx -y dembrandt@latest install-browser
      npx -y dembrandt@latest $(APP_URL) /search /orders --no-sandbox \
        --cookie-file $(Agent.TempDirectory)/session.json \
        --tokens tokens.json --max-off-token 10 --tokens-report $(Build.ArtifactStagingDirectory)/rendered.md
    displayName: Rendered values against tokens
```

Produce `session.json` once on a workstation with `dembrandt <url> --login --save-storage-state session.json` and store it as a secure file; it carries cookies, localStorage and sessionStorage, so single-page apps that keep their sign-in in sessionStorage work too.

## Exit codes

A pipeline can branch on the exit code; "design drifted" and "extraction broke" are distinct:

| Code | Meaning |
|---|---|
| `0` | Success, or stable (no drift) under `--compare` |
| `1` | Drift detected (`--compare`) |
| `2` | Extraction failure (`EXTRACTION_FAILED`, `BROWSER_UNAVAILABLE`), a host that does not resolve (`HOST_NOT_FOUND`), or a site that answered with a block page the tool recognises (`PAGE_BLOCKED`). A blocked page inside a crawl is left out and the run still succeeds: compare `meta.crawl.pagesFound` with `pagesRequested` |
| `3` | Cloud sync failed under `--key`; the extraction itself succeeded |
| `4` | Skipped: robots.txt refused the target, under `DEMBRANDT_ENFORCE_ROBOTS=1` |
| `67` | Navigation/connection timeout (`NAVIGATION_TIMEOUT`), retryable, try `--slow` |

With `--json-only`, a failure also prints a machine-readable `{ "error": { "code", "message" } }` to stdout.

`3` exists so a pipeline can tell "this run was not recorded" apart from "the extractor is broken". Passing `--key` states an intent, and a run that could not meet it has not done what was asked, even though its output is valid: the payload was over the size limit, the key was rejected, or the API was unreachable. Reporting success there means drift tracking stops recording and nothing ever says so.

## Unattended runs: `DEMBRANDT_ENFORCE_ROBOTS=1`

By default a `robots.txt` disallow warns and the run continues. That is right when a person runs the CLI against a site they are responsible for: the tool has no standing to overrule them, and the warning is information rather than a gate.

It is not right where nobody is deciding. Set `DEMBRANDT_ENFORCE_ROBOTS=1` in scheduled jobs, containers and any server-side use, and a disallow — or a `robots.txt` that cannot be read at all — skips the target with exit `4` before the browser is launched. Both the CLI and the MCP server honour it.

A site with no `robots.txt` is not a site that refused: `404` and `410` mean there are no rules to honour and the run proceeds. Every other response we cannot read as rules — a refusal, a rate limit, a bot wall, a `5xx` — skips.

Exit `4` is a decision by the site, not a failure of the run, so a job that iterates over URLs should count it separately from `2` rather than failing the build:

```bash
dembrandt "$url" --json-only || code=$?
case "${code:-0}" in
  0) ;;
  4) echo "skipped by robots.txt: $url" ;;
  *) failed=1 ;;
esac
```

The rules follow [RFC 9309](https://www.rfc-editor.org/rfc/rfc9309.html). A `User-agent: Dembrandt` group applies to every run, whatever `--user-agent` says, and `*` applies when there is none. Query strings and percent-encoded paths are compared too.

Pages a crawl or a sitemap finds are held to the rules without the variable as well. A disallowed page is skipped, a `5xx` from `robots.txt` leaves only the pages you named, and `Crawl-delay` is kept, up to 30 seconds.

Two things differ from the standard. A page you name yourself is read with a warning. A `robots.txt` that fails without an answer, such as a timeout, does not stop a crawl, because a proxy or a certificate can stop our request and still let the browser through.

**Rate limiting is not a sync failure.** Exceeding the account quota (20/hour, 200/day, 500/week) still warns and exits `0`, because hitting a quota is the system working as designed rather than a fault to fix, and a snapshot job should not turn a deploy pipeline red for it. A rejected key, an oversized payload or an unreachable API are the opposite: they need someone to act, and nobody acts on what nobody sees.

Drift (`1`) takes precedence when both apply, since drift is the more actionable signal and the sync failure is printed regardless.

## Intranet pages: `DEMBRANDT_ALLOW_PRIVATE_FETCH=1`

Logo, favicon, PDF logo and sitemap files are fetched from Node, outside the browser. A public page may only send those fetches to public addresses, so it cannot point them at your machine or your network. A page on a local IP, `localhost` or a `.localhost` name may name private hosts. A page reached by any other name counts as public, whatever it resolves to: a DNS answer can be changed by whoever owns the name, and a proxy hides where the page came from.

For an intranet or staging site reached by name, set `DEMBRANDT_ALLOW_PRIVATE_FETCH=1` for that run; for the MCP server, in the client's `env` block. Without it the extraction still completes, but it may lose inlined logo bytes and the sitemap.

This covers those files only. The CLI opens the address you give it, private or not, and the page in its browser can make its own requests. To extract addresses you did not choose yourself, use the MCP server, which checks every connection of the browser it starts. Neither checks a browser given with `BROWSER_CDP_ENDPOINT`.

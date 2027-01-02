import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const indexJs = fileURLToPath(new URL('../index.js', import.meta.url));
const PAGE = `<nav><a href="/a">First page</a><a href="/b">Second page</a><a href="/kengät">Shoes</a></nav>
  <script>fetch('/automated=' + navigator.webdriver)</script><main><h1>Crawl fixture</h1><p>${'Body copy. '.repeat(20)}</p></main>`;

/** Runs the CLI against a site with this robots.txt and returns when each page was asked for. */
async function crawl(t: TestContext, robots: string, status = 200): Promise<Map<string, number> & { visitor?: string; automated?: string }> {
  const asked: Map<string, number> & { visitor?: string; automated?: string } = new Map();
  const server = createServer((req, res) => {
    const isRobots = req.url === '/robots.txt';
    if (req.url!.startsWith('/automated=')) asked.automated = req.url!.split('=')[1];
    else if (!isRobots && req.url !== '/favicon.ico') {
      asked.set(req.url!, Date.now());
      asked.visitor = req.headers['user-agent'];
    }
    res.writeHead(isRobots ? status : 200, { 'content-type': isRobots ? 'text/plain; charset=utf-8' : 'text/html; charset=utf-8' });
    res.end(isRobots ? robots : PAGE);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const cwd = mkdtempSync(join(tmpdir(), 'dembrandt-crawl-'));
  t.after(() => { server.close(); rmSync(cwd, { recursive: true, force: true }); });
  const { port } = server.address() as { port: number };
  await promisify(execFile)('node', [indexJs, `http://127.0.0.1:${port}`, '--dom', '--crawl', '5'], { cwd, timeout: 100_000 });
  return asked;
}

test('a crawl obeys a rule with ä in it and the delay a site asks for', { timeout: 120_000 }, async (t) => {
  const asked = await crawl(t, 'User-agent: *\nCrawl-delay: 2\nDisallow: /kengät\n');
  assert.deepEqual([...asked.keys()].sort(), ['/', '/a', '/b']);
  const times = [...asked.values()].sort((a, b) => a - b);
  // The browser takes a moment to send a request, so the gap is not exactly two seconds.
  assert.ok(times[2] - times[1] > 1500, `pages were asked for ${times[2] - times[1]} ms apart`);
});

test('a crawl reads only the named page after a server error, and the site sees who came', { timeout: 120_000 }, async (t) => {
  const asked = await crawl(t, '', 503);
  assert.deepEqual([...asked.keys()], ['/']);
  assert.match(asked.visitor!, /Dembrandt\/\d/);
  assert.equal(asked.automated, 'true');
});

test('a crawl reads only the named page when the site refuses Dembrandt by name', { timeout: 120_000 }, async (t) => {
  assert.deepEqual([...(await crawl(t, 'User-agent: Dembrandt\nDisallow: /\n')).keys()], ['/']);
});

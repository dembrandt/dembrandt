import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright';
import { isBlockPage, isErrorPage, PageBlockedError, throwIfBlocked } from '../lib/extractors/block-page.js';
import { extractBranding } from '../lib/extractors/index.js';
import { classifyError, EXIT } from '../lib/exit-codes.js';

const seen = (title: string, elements: number, empty = false, challenge = false) => ({ title, elements, empty, challenge });

for (const title of ['Access Denied', 'Just a moment...', 'Attention Required! | Cloudflare', '403 Forbidden', '429 Too Many Requests',
  '503 Service Temporarily Unavailable', 'ERROR: The request could not be satisfied', 'Vercel Security Checkpoint', 'Pardon Our Interruption', 'Sucuri WebSite Firewall - Access Denied', 'Access denied | shop.example used Cloudflare to restrict access']) {
  test(`a refused status with a known title is a block page: ${title}`, () => assert.equal(isBlockPage(403, seen(title, 12)), true));
}

test('a refused status with nothing on the page is a block page', () => {
  assert.equal(isBlockPage(403, seen('shop.example', 4, true)), true);
});

test('a challenge page is recognised in any language, and only when refused and small', () => {
  assert.equal(isBlockPage(403, seen('Nur einen Moment…', 33, false, true)), true);
  assert.equal(isBlockPage(405, seen('Human Verification', 12)), true);
  assert.equal(isBlockPage(567, seen('请求已被拦截', 43)), true);
  assert.equal(isBlockPage(200, seen('Acme', 33, false, true)), false);
  assert.equal(isBlockPage(403, seen('Acme', 900, false, true)), false);
});

test('a real page is never a block page', () => {
  assert.equal(isBlockPage(200, seen('Access Denied', 3)), false);
  assert.equal(isBlockPage(null, seen('Access Denied', 3)), false);
  assert.equal(isBlockPage(404, seen('', 3, true)), false);
  assert.equal(isBlockPage(403, seen('Acme', 900)), false);
  assert.equal(isBlockPage(403, seen('Access denied', 400)), false);
  assert.equal(isBlockPage(403, seen('Access denied | Acme Museum', 60)), false);
});

test('a blocked page is a failure a retry cannot fix', () => {
  assert.deepEqual(classifyError(new PageBlockedError(403)), { code: 'PAGE_BLOCKED', exit: EXIT.RUNTIME });
});

test('extractBranding fails on a block page and reads a real page sent with the same status', { timeout: 120000 }, async () => {
  const server = createServer((req, res) => {
    res.writeHead(req.url === '/robots.txt' ? 404 : 403, { 'content-type': 'text/html' });
    res.end(req.url === '/denied'
      ? `<title>Access Denied</title><h1>Access Denied</h1>${'You do not have permission to access this server. '.repeat(4)}`
      : `<title>Acme</title><h1>Acme</h1><div style="width:600px;height:300px">${'Tools for people who build things. '.repeat(8)}</div>`);
  });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const spinner = { text: '', start() { return this; }, stop() { return this; }, warn() { return this; }, fail() { return this; }, succeed() { return this; } };
  const browser = await chromium.launch();
  try {
    await assert.rejects(extractBranding(`${at}/denied`, spinner as never, browser), PageBlockedError);
    assert.equal((await extractBranding(`${at}/real`, spinner as never, browser)).meta.httpStatus, 403);
  } finally {
    await browser.close();
    server.close();
  }
});

test('a page without plain text is read when it shows a form, an image or a shadow root', async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    for (const body of ['<input placeholder="Email"><input type="submit">', '<svg width="80" height="20"></svg>',
      '<div style="height:300px;background:linear-gradient(red,blue)"></div>', '<h1>Acme</h1><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>',
      '<h1>Sign in</h1><script src="https://a.b.eu-west-1.token.awswaf.com/a/challenge.js"></script>',
      '<div id="h"></div><script>h.attachShadow({ mode: "open" }).innerHTML = "<h1>Portal</h1>"</script>']) {
      await page.setContent(`<title>Acme</title><body>${body}</body>`);
      await throwIfBlocked(page, 401);
    }
    for (const src of ['/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1', 'https://ct.captcha-delivery.com/c.js', 'https://a.b.eu-west-1.captcha.awswaf.com/a/captcha.js']) {
      await page.setContent(`<title>请稍候…</title><body><h1>正在进行安全验证</h1><script src="${src}"></script></body>`);
      await assert.rejects(throwIfBlocked(page, 403), PageBlockedError, src);
    }
    await page.setContent('<title>shop.example</title><body><iframe></iframe><script>1</script></body>');
    await assert.rejects(throwIfBlocked(page, 403), PageBlockedError);
  } finally {
    await browser.close();
  }
});

for (const [title, heading] of [['Page not found | Acme', ''], ['404', ''], ['Acme', 'Oops! Page not found'], ['Acme', "This page doesn't exist."], ['404: This page could not be found', ''], ['Error 404 - Acme', ''], ['Acme', 'Page Not Found (404)']])
  test(`an error page that answers 200 is told: ${title} ${heading}`, () => assert.equal(isErrorPage(200, title, heading), true));

for (const [title, heading] of [['Acme', 'Fix "page not found" in your app'], ['How to design a 404 page', '404 page examples'], ['Not Found Records', 'New releases'], ['Not Found | Acme docs', 'not-found.js'], ['', '']])
  test(`a page about errors is not one: ${title} ${heading}`, () => assert.equal(isErrorPage(200, title, heading), false));

test('an error status is an error page whatever it says', () => assert.equal(isErrorPage(404, 'Acme', 'Welcome'), true));

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computePagesRequested, redirectedOffSite, scoreUrl } from '../lib/discovery.js';

test('computePagesRequested: explicit paths count the homepage plus each path', () => {
  assert.equal(
    computePagesRequested({ hasExplicitPaths: true, explicitPathCount: 3, isSitemap: false, sitemapMax: null, crawlN: null }),
    4,
  );
});

test('computePagesRequested: sitemap without --crawl reports the 20-page default plus the homepage', () => {
  assert.equal(
    computePagesRequested({ hasExplicitPaths: false, explicitPathCount: 0, isSitemap: true, sitemapMax: 20, crawlN: null }),
    21,
  );
});

test('computePagesRequested: sitemap combined with --crawl N reports sitemapMax + 1, not crawlN', () => {
  assert.equal(
    computePagesRequested({ hasExplicitPaths: false, explicitPathCount: 0, isSitemap: true, sitemapMax: 4, crawlN: 5 }),
    5,
  );
});

test('computePagesRequested: auto-crawl reports crawlN directly', () => {
  assert.equal(
    computePagesRequested({ hasExplicitPaths: false, explicitPathCount: 0, isSitemap: false, sitemapMax: null, crawlN: 5 }),
    5,
  );
});

test('computePagesRequested: no technique matched falls back to null', () => {
  assert.equal(
    computePagesRequested({ hasExplicitPaths: false, explicitPathCount: 0, isSitemap: false, sitemapMax: null, crawlN: null }),
    null,
  );
});

test('scoreUrl: files that are not pages are excluded', () => {
  for (const p of ['/llms.txt', '/feed.xml', '/manifest.json', '/README.md', '/logo.svg']) {
    assert.equal(scoreUrl(p), -1, p);
  }
  assert.ok(scoreUrl('/about') > 0);
  assert.ok(scoreUrl('/index.html') > 0);
  assert.ok(scoreUrl('/learn/vue.js') > 0);
});

test('redirectedOffSite: a crawled link that lands on a sign-in host is off site', () => {
  assert.equal(redirectedOffSite('https://github.com/login?client_id=a', 'https://www.example.com/app', 'https://www.example.com/'), true);
});

test('redirectedOffSite: a page on the requested host or the home host is kept', () => {
  assert.equal(redirectedOffSite('https://www.example.com/about', 'https://www.example.com/about', 'https://www.example.com/'), false);
  assert.equal(redirectedOffSite('https://www.example.com/docs', 'https://example.com/docs', 'https://www.example.com/'), false);
  assert.equal(redirectedOffSite('https://other.net/app', 'https://other.net/app', 'https://www.example.com/'), false);
  assert.equal(redirectedOffSite('https://blog.example.com/', 'https://www.example.com/blog', 'https://www.example.com/'), false);
  assert.equal(redirectedOffSite('https://docs.example.com/', 'https://example.com/docs', 'https://www.example.com/'), false);
  assert.equal(redirectedOffSite('https://www.example.com./a', 'https://example.com/a', 'https://example.com/'), false);
});

test('redirectedOffSite: a lookalike host is not the same site', () => {
  assert.equal(redirectedOffSite('https://notexample.com/', 'https://www.example.com/a', 'https://www.example.com/'), true);
  assert.equal(redirectedOffSite('about:blank', 'https://www.example.com/a', 'https://www.example.com/'), true);
});

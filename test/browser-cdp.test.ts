import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { connectCdp, redactCdpEndpoint } from '../lib/browser.js';

const SECRETS = /user|pw|PATHSECRET|QSECRET/;

async function playwrightMessage(endpoint: string): Promise<string> {
  try {
    await chromium.connectOverCDP(endpoint, { timeout: 3000 });
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error('connected to a closed port');
}

test('connectCdp throws the refusal with the endpoint already removed', async () => {
  const endpoint = 'wss://user:pw@127.0.0.1:1/devtools/browser/PATHSECRET?token=QSECRET';
  await assert.rejects(connectCdp(chromium, endpoint), (err: Error) =>
    !SECRETS.test(err.message) && !SECRETS.test(err.stack ?? '') && !('log' in err) && err.message.includes('<BROWSER_CDP_ENDPOINT>'));
});

test('a refused wss endpoint is reported without its credentials or path', async () => {
  const endpoint = 'wss://user:pw@127.0.0.1:1/devtools/browser/PATHSECRET?token=QSECRET';
  const raw = await playwrightMessage(endpoint);
  assert.match(raw, /PATHSECRET/);
  const shown = redactCdpEndpoint(raw, endpoint);
  assert.doesNotMatch(shown, SECRETS);
  assert.match(shown, /<BROWSER_CDP_ENDPOINT>/);
  assert.match(shown, /ECONNREFUSED/);
});

test('a refused http endpoint is reported without its token', async () => {
  const endpoint = 'http://127.0.0.1:1/?token=QSECRET';
  const raw = await playwrightMessage(endpoint);
  assert.match(raw, /QSECRET/);
  assert.doesNotMatch(redactCdpEndpoint(raw, endpoint), SECRETS);
});

test('terminal colour codes after the endpoint survive', () => {
  const endpoint = 'wss://host.example/s/PATHSECRET';
  const shown = redactCdpEndpoint(`  - \x1b[2m<ws connecting> ${endpoint}\x1b[22m`, endpoint);
  assert.equal(shown, '  - \x1b[2m<ws connecting> <BROWSER_CDP_ENDPOINT>\x1b[22m');
});

test('other hosts in the message are left alone', () => {
  const shown = redactCdpEndpoint('page.goto: https://example.com/pricing failed', 'wss://cdp.example.net/QSECRET');
  assert.equal(shown, 'page.goto: https://example.com/pricing failed');
});

test('an endpoint that is not a URL is still removed verbatim', () => {
  assert.equal(redactCdpEndpoint('cannot reach QSECRET-host', 'QSECRET-host'), 'cannot reach <BROWSER_CDP_ENDPOINT>');
});

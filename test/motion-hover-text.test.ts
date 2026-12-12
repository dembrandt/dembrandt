import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { extractMotion } from '../lib/extractors/breakpoints.js';

let browser: Browser | null = null;
let launchError: unknown = null;
before(async () => { try { browser = await chromium.launch(); } catch (e) { launchError = e; } });
after(async () => { await browser?.close().catch(() => {}); });

test('hover pattern text is cut to printable ASCII, so a page cannot write escapes to the terminal', async (t) => {
  if (launchError) { t.skip(`chromium unavailable: ${launchError}`); return; }
  const tab = await browser!.newPage();
  try {
    await tab.setContent('<style>a:hover{transform:translateY(-2px)}</style><a href="#" style="display:inline-block">Go&#27;]52;c;cHduZWQ=&#7;</a>');
    const motion = await extractMotion(tab);
    const texts = JSON.stringify(motion);
    assert.ok(texts.includes('Go]52;c;cHduZWQ='), `hover text missing: ${texts}`);
    assert.doesNotMatch(texts, /\\u001b|\\u0007/);
  } finally {
    await tab.close();
  }
});

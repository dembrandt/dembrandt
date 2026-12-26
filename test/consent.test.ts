import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { dismissConsent, removeConsent } from '../lib/extractors/consent.js';

// The two banner placements the old main-document-only pass could not reach:
// an open shadow root, and a child iframe. Each fixture marks window.__accepted
// on click so the assertion is on the click actually landing, not on the
// returned label.

const SHADOW_FIXTURE = `<!doctype html><html><body>
<div id="host"></div>
<script>
  window.__accepted = false;
  const root = document.getElementById('host').attachShadow({ mode: 'open' });
  root.innerHTML =
    '<div style="position:fixed;inset:auto 0 0 0;height:120px;background:#222">' +
    '<p>We use cookies</p>' +
    '<button id="uc-btn-accept-banner">Accept All</button></div>';
  root.getElementById('uc-btn-accept-banner')
      .addEventListener('click', () => { window.__accepted = true; });
</script></body></html>`;

const IFRAME_INNER = `<!doctype html><html><body style="margin:0">
<div style="height:100px;background:#111;color:#fff">
  <p>This site uses cookies for consent purposes</p>
  <button class="message-button">Yes, I accept</button>
</div>
<script>
  document.querySelector('.message-button')
    .addEventListener('click', () => { document.title = 'accepted'; });
</script></body></html>`;

const IFRAME_FIXTURE = `<!doctype html><html><body>
<h1>Site content</h1>
<iframe id="sp_message_iframe_1" style="position:fixed;inset:0;width:100%;height:200px"
        srcdoc="${IFRAME_INNER.replace(/"/g, '&quot;')}"></iframe>
</body></html>`;

// A plain page with a "Continue" button and no consent language: the text
// fallback must not fire here, or every site with a CTA gets a phantom click.
const DECOY_FIXTURE = `<!doctype html><html><body>
<h1>Pricing</h1>
<button id="cta" onclick="window.__accepted = true">Continue</button>
<script>window.__accepted = false;</script></body></html>`;

// Consent UI offering reject first — the sweep must never take that path.
const REJECT_FIRST_FIXTURE = `<!doctype html><html><body>
<div class="cky-consent-bar">
  <p>We use cookies to improve your experience</p>
  <button id="no" onclick="window.__rejected = true">Reject all</button>
  <button class="cky-btn-accept" onclick="window.__accepted = true">Accept all</button>
</div>
<script>window.__accepted = false; window.__rejected = false;</script></body></html>`;

let browser: Browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close().catch(() => {}); });

test('dismissConsent pierces an open shadow root', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(SHADOW_FIXTURE, { waitUntil: 'load' });
    // The button exists only inside the shadow root, so any hit at all proves
    // the walk pierced it; which selector matched first is not the contract.
    assert.notEqual(await dismissConsent(page), null);
    assert.equal(await page.evaluate(() => (window as any).__accepted), true);
  } finally {
    await page.close().catch(() => {});
  }
});

test('dismissConsent reaches a banner inside a child iframe', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(IFRAME_FIXTURE, { waitUntil: 'load' });
    const hit = await dismissConsent(page);
    assert.equal(hit, 'frame:.message-button');
    const inner = page.frames().find((f) => f !== page.mainFrame());
    assert.equal(await inner!.title(), 'accepted');
  } finally {
    await page.close().catch(() => {});
  }
});

test('dismissConsent leaves a non-consent page alone', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(DECOY_FIXTURE, { waitUntil: 'load' });
    assert.equal(await dismissConsent(page), null);
    assert.equal(await page.evaluate(() => (window as any).__accepted), false);
  } finally {
    await page.close().catch(() => {});
  }
});

test('dismissConsent accepts rather than rejects', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(REJECT_FIRST_FIXTURE, { waitUntil: 'load' });
    assert.notEqual(await dismissConsent(page), null);
    assert.equal(await page.evaluate(() => (window as any).__accepted), true);
    assert.equal(await page.evaluate(() => (window as any).__rejected), false);
  } finally {
    await page.close().catch(() => {});
  }
});

test('dismissConsent never clicks a link that leaves the page', async () => {
  const page = await browser!.newPage();
  try {
    await page.setContent(
      '<html><body><p>We use cookies.</p><a href="https://elsewhere.test/post/1" aria-label="I agree with this take">a quoted post</a></body></html>',
      { waitUntil: 'load' },
    );
    assert.equal(await dismissConsent(page), null);
    assert.equal(page.url(), 'about:blank');
  } finally {
    await page.close();
  }
});

test('dismissConsent follows an accept link on the same origin', async () => {
  const page = await browser!.newPage();
  try {
    await page.route('https://shop.test/**', (route) => route.fulfill({
      contentType: 'text/html',
      body: route.request().url().includes('accept')
        ? '<html><body><p id="done">Thanks</p></body></html>'
        : '<html><body><p>We use cookies.</p><a href="/cookies/accept?all=1" aria-label="agree">Accept</a></body></html>',
    }));
    await page.goto('https://shop.test/');
    assert.notEqual(await dismissConsent(page), null);
    await page.waitForSelector('#done');
  } finally {
    await page.close();
  }
});

test('dismissConsent still clicks a banner link that stays on the page', async () => {
  const page = await browser!.newPage();
  try {
    await page.setContent(
      '<html><body><div id="banner"><p>We use cookies.</p><a href="#" aria-label="agree" onclick="document.getElementById(\'banner\').remove(); return false;">OK</a></div></body></html>',
      { waitUntil: 'load' },
    );
    assert.notEqual(await dismissConsent(page), null);
    assert.equal(await page.locator('#banner').count(), 0);
  } finally {
    await page.close();
  }
});

test('dismissConsent gives up on a frame that never answers', { timeout: 30000 }, async () => {
  const page = await browser!.newPage();
  try {
    await page.route('https://stalled.test/**', () => {});
    await page.setContent(
      '<html><body><p>Plain page.</p><iframe src="https://stalled.test/embed"></iframe></body></html>',
      { waitUntil: 'domcontentloaded' },
    );
    const started = Date.now();
    assert.equal(await dismissConsent(page), null);
    assert.ok(Date.now() - started < 15000);
  } finally {
    await page.close().catch(() => {});
  }
});

test('removeConsent takes the banner away and leaves a page whose body carries its state class', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent('<body class="cmplz-optin cookie-banner-open"><h1>Site</h1><div id="cmplz-cookiebanner-container">Accept</div></body>');
    await removeConsent(page);
    assert.equal(await page.evaluate(() => document.body.innerText.trim()), 'Site');
  } finally {
    await page.close().catch(() => {});
  }
});

const zhNotice = (text: string, label: string) =>
  `<body><h1>首页</h1><div id="notice"><p>${text}</p><div><button onclick="window.__clicked = true">${label}</button></div></div></body>`;

async function clicksIn(html: string): Promise<boolean> {
  const page = await browser.newPage();
  try {
    await page.setContent(html);
    await dismissConsent(page);
    return await page.evaluate(() => (window as unknown as { __clicked?: boolean }).__clicked === true);
  } finally {
    await page.close().catch(() => {});
  }
}

for (const label of ['同意', '我同意', '接受全部', '全部接受', '接受所有 Cookie', '同意并继续', '接受并关闭', '我知道了', '允許所有']) {
  test(`dismissConsent accepts a Chinese cookie notice: ${label}`, async () => {
    assert.equal(await clicksIn(zhNotice('本网站使用 Cookie 以改善您的体验。', label)), true);
  });
}

for (const label of ['拒绝', '不同意', '仅接受必要 Cookie', '管理 Cookie', '同意并登录', '同意协议并注册']) {
  test(`dismissConsent leaves a Chinese button that is not a plain accept: ${label}`, async () => {
    assert.equal(await clicksIn(zhNotice('本网站使用 Cookie 以改善您的体验。', label)), false);
  });
}

test('dismissConsent leaves a Chinese accept button that is not about cookies', async () => {
  assert.equal(await clicksIn(zhNotice('请阅读并同意用户协议和隐私政策。', '同意')), false);
  const terms = '<div id="app"><div><p>请阅读并同意用户协议。</p><button onclick="window.__clicked = true">同意</button></div>';
  assert.equal(await clicksIn(`<body>${terms}<footer>Cookie 政策</footer></div></body>`), false);
  assert.equal(await clicksIn(`<body>${terms}<script>document.cookie;</script></div></body>`), false);
  assert.equal(await clicksIn(`<body><div><div><p>允许获取您的位置信息？</p><button onclick="window.__clicked = true">允许</button></div><footer>Cookie</footer></div></body>`), false);
});

test('dismissConsent accepts a Chinese notice with a long inline style', async () => {
  const style = `<style>${'.x{color:red}'.repeat(300)}</style>`;
  assert.equal(await clicksIn(zhNotice(`本网站使用 Cookie 以改善您的体验。${style}`, '同意')), true);
});

const YES = (label: string) => `<button onclick="window.__clicked = true">${label}</button>`;
const onShortPage = (dialog: string) => `<body><div id="app"><h1>首页</h1>${dialog}<footer>Cookie 政策</footer></div></body>`;

for (const [what, dialog] of [
  ['a short heading', `<div><h3>用户协议</h3><div>${YES('同意')}</div></div>`],
  ['terms in a frame', `<div><h3>用户协议</h3><iframe srcdoc="条款"></iframe><button>拒绝</button>${YES('同意')}</div>`],
  ['only a link', `<div><a href="#">用户协议</a>${YES('同意')}</div>`],
  ['a permission', `<div><h3>位置权限</h3>${YES('允许')}</div>`],
  ['a sign-up line', `<div><p>注册即表示您同意用户协议、隐私政策和 Cookie 政策</p>${YES('同意并继续')}</div>`],
  ['service rules', `<div><p>请阅读并同意《用户服务规则》和《Cookie 政策》</p>${YES('同意')}</div>`],
  ['only documents', `<div><p>请阅读《隐私说明》和《Cookie 政策》</p>${YES('同意')}</div>`],
  ['a sign-in line, misspelled', `<div><p>登陆即表示同意使用 Cookie</p>${YES('同意')}</div>`],
  ['a purchase', `<div><p>确认购买，支付 ¥99。页面使用 Cookie。</p>${YES('同意并继续')}</div>`],
  ['a renewal', `<div><p>开通自动续费，每月 ¥25。页面使用 Cookie。</p>${YES('同意')}</div>`],
  ['an age check', `<div><p>您已年满18岁？本网站使用 Cookie。</p>${YES('同意')}</div>`],
  ['notifications', `<div><p>允许发送通知？我们使用 Cookie。</p>${YES('允许')}</div>`],
  ['Japanese terms', `<div><p>利用規約およびCookieポリシーに同意してください</p>${YES('同意')}</div>`],
  ['a form', `<form onsubmit="window.__clicked = true; return false"><p>我们使用 Cookie</p><input type="submit" value="同意"></form>`],
  ['a text field', `<div><p>订阅邮件，我们使用 Cookie</p><input type="email">${YES('同意')}</div>`],
]) {
  test(`dismissConsent leaves a Chinese dialog that asks for something else: ${what}`, async () => {
    assert.equal(await clicksIn(onShortPage(dialog)), false);
  });
}

test('dismissConsent accepts a Chinese notice that also links its cookie policy', async () => {
  assert.equal(await clicksIn(onShortPage(`<div><p>我们使用 Cookie 改善体验，详见《Cookie 政策》。</p>${YES('同意')}</div>`)), true);
});

for (const [what, row] of [
  ['a policy link', `<a href="#">查看隐私政策</a>${YES('全部接受')}`],
  ['checkboxes', `<label><input type="checkbox">必要</label><label><input type="checkbox">统计分析</label>${YES('全部接受')}`],
]) {
  test(`dismissConsent accepts a Chinese notice whose button row holds ${what}`, async () => {
    assert.equal(await clicksIn(onShortPage(`<div><p>本网站使用 Cookie 以改善您的体验。</p><div>${row}</div></div>`)), true);
  });
}

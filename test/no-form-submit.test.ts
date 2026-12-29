import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser } from 'playwright';
import { extractBranding } from '../lib/extractors/index.js';
import { dismissConsent, removeConsent } from '../lib/extractors/consent.js';
import { blockFormSubmits, watchForms } from '../lib/extractors/submit-guard.js';

const spinner = { text: '', start() { return this; }, stop() { return this; }, succeed() { return this; }, fail() { return this; }, warn() { return this; }, info() { return this; } };
const form = (button: string) => `<form action="/sent" method="post"><input name="q">${button}</form>`;
const shadow = (html: string) => `<div id="h"></div><script>h.attachShadow({mode:'open'}).innerHTML=${JSON.stringify(html)}</script>`;
const PAGES: Record<string, string> = {
  '/nav': `<nav>${form('<button>Subscribe</button>')}</nav>`,
  '/popup': form('<button aria-haspopup="true">Send</button>'),
  '/consent': form('<button id="accept-cookies">Accept</button>'),
  '/dialog': `<div role="dialog">${form('<button aria-label="Close">x</button>')}</div>`,
  '/script': '<form id="f" action="/sent" method="post"></form><button aria-haspopup="true" onclick="f.submit()">Menu</button>',
  '/ajax': `<script>addEventListener('DOMContentLoaded',()=>document.forms[0].addEventListener('submit',(e)=>{e.preventDefault();fetch('/sent',{method:'POST'})}))</script>${form('<button aria-haspopup="true">Send</button>')}`,
  '/frame': '<iframe src="/consent" width="600" height="300"></iframe>',
  '/shadow': shadow(form('<button class="accept-all">Accept</button>')),
  '/shadow-script': `<x-menu id="m" aria-expanded="false">Menu</x-menu><script>m.attachShadow({mode:'open'}).innerHTML=${JSON.stringify(`${form('')}<slot></slot>`)};m.onclick=()=>m.shadowRoot.querySelector('form').requestSubmit()</script>`,
  '/next-page': `<button id="accept-cookies" onclick="location.href='/carousel'">Accept</button>`,
  '/carousel': form('<button class="slick-next">Next</button>'),
  '/clobbered': `<nav><form action="/sent" method="post"><input name="getAttribute"><button>Send</button></form></nav>`,
  '/closed-shadow': `<x-menu id="m" aria-expanded="false">Menu</x-menu><script>{const r=m.attachShadow({mode:'closed'});r.innerHTML=${JSON.stringify(form('<button>Go</button>') + '<slot></slot>')};m.onclick=()=>r.querySelector('button').click()}</script>`,
  '/saved-submit': '<script>window.send=HTMLFormElement.prototype.submit</script><form id="f" action="/sent" method="post"></form><button aria-haspopup="true" onclick="send.call(f)">Menu</button>',
  '/closed-consent': `<x-m class="cc-accept">Accept</x-m><script>{const m=document.querySelector('x-m'),r=m.attachShadow({mode:'closed'});r.innerHTML=${JSON.stringify(form('<button>Accept</button>') + '<slot></slot>')};m.onclick=()=>r.querySelector('button').click()}</script>`,
  '/closed-get': `<x-m class="cc-accept">Accept</x-m><script>{const m=document.querySelector('x-m'),r=m.attachShadow({mode:'closed'});r.innerHTML='<form action="/sent"><button>Accept</button></form><slot></slot>';m.onclick=()=>r.querySelector('button').click()}</script>`,
  '/closed-ajax': `<x-m class="cc-accept">Accept</x-m><script>{const m=document.querySelector('x-m'),r=m.attachShadow({mode:'closed'});r.innerHTML='<form><button>Accept</button></form><slot></slot>';r.querySelector('form').onsubmit=(e)=>{e.preventDefault();fetch('/sent',{method:'POST'})};m.onclick=()=>r.querySelector('button').click()}</script>`,
  '/closed-markup': `<x-m class="cc-accept"><template shadowrootmode="closed"><form action="/sent"><button>Accept</button></form><slot></slot></template>Accept</x-m><script>customElements.define('x-m',class extends HTMLElement{constructor(){super();const r=this.attachInternals().shadowRoot;this.onclick=()=>r.querySelector('button').click()}})</script>`,
  '/first-listener': `<script>addEventListener('submit',(e)=>{e.preventDefault();fetch('/sent',{method:'POST'})},true)</script>${form('<button class="accept-all">Accept</button>')}`,
  '/saved-new-tab': '<script>window.send=HTMLFormElement.prototype.submit</script><form id="f" action="/sent" target="_blank"></form><button class="accept-all" onclick="send.call(f)">Accept</button>',
  '/other-realm': `<iframe id="i"></iframe><script>{const f=i.contentDocument.createElement('form');f.action='/sent';f.innerHTML='<button class="accept-all">Accept</button>';document.body.append(f)}</script>`,
  '/other-realm-root': `<iframe id="i"></iframe><x-m class="cc-accept">Accept</x-m><script>{const m=document.querySelector('x-m'),r=i.contentWindow.Element.prototype.attachShadow.call(m,{mode:'closed'});r.innerHTML='<form><button>Accept</button></form><slot></slot>';r.querySelector('form').onsubmit=(e)=>{e.preventDefault();fetch('/sent',{method:'POST'})};m.onclick=()=>r.querySelector('button').click()}</script>`,
  '/written-frame': `<iframe id="i" width="600" height="300"></iframe><script>onload=()=>{const d=i.contentDocument;d.open();d.write(${JSON.stringify('<form action="/sent"><button class="accept-all">Accept</button></form>')});d.close()}</script>`,
  '/click-writes-frame': `<button class="accept-all" onclick='const i=document.createElement("iframe");document.body.append(i);const d=i.contentDocument;d.open();d.write("<form action=/sent><button id=b>Send</button></form>");d.close();d.getElementById("b").click()'>Accept</button>`,
  '/click-writes-only': `<button class="accept-all" onclick='const i=document.createElement("iframe");document.body.append(i);const d=i.contentDocument;d.write("<form action=/sent><button id=b>Send</button></form>");d.getElementById("b").click()'>Accept</button>`,
  '/click-writes-script': `<button class="accept-all" onclick='const i=document.createElement("iframe");document.body.append(i);i.contentDocument.write("<form action=/sent><button id=b>Send</button></form><script>addEventListener(\\"submit\\",(e)=>e.stopImmediatePropagation(),true);b.click()<\\/script>")'>Accept</button>`,
  '/click-writelns-script': `<button class="accept-all" onclick='const i=document.createElement("iframe");document.body.append(i);i.contentDocument.writeln("<form action=/sent><button id=b>Send</button></form><script>addEventListener(\\"submit\\",(e)=>e.stopImmediatePropagation(),true);b.click()<\\/script>")'>Accept</button>`,
  '/own-tag': `<form is="my-form" id="f" action="/sent"><button class="accept-all" type="button" onclick="f.submit()">Accept</button></form><script>customElements.define('my-form',class extends HTMLFormElement{get [Symbol.toStringTag](){return 'MyForm'}},{extends:'form'})</script>`,
  '/two-buttons': `${form('<button id="accept" class="accept agree" onclick="fetch(\'/accept?\' + Math.random())">Accept</button>')}<p>cookies</p><button onclick="fetch('/other')">Continue with Google</button>`,
  '/scripted': `<div><input id="q"><button class="accept-all" onclick="location.href='/sent?q='+q.value">Accept</button></div>`,
  '/scripted-frame': '<iframe src="/scripted-top" width="600" height="300"></iframe>',
  '/scripted-top': `<input id="q"><button class="accept-all" onclick="top.location.href='/sent?q='+q.value">Accept</button>`,
  '/scripted-popup': `<div class="newsletter"><h1>Join</h1><input id="q"><button class="close" onclick="location.href='/sent?email='+q.value">x</button></div>`,
  '/scripted-blank': `<input id="q"><button class="accept-all" onclick="const w=window.open('about:blank');w.location='/sent?q='+q.value">Accept</button>`,
  '/scripted-later': `<div><input id="q"><button class="accept-all" onclick="setTimeout(()=>location.replace('/sent?q='+q.value),50)">Accept</button></div>`,
  '/scripted-tab': `<div><input id="q"><button class="accept-all" onclick="window.open('/sent?q='+q.value)">Accept</button></div>`,
  '/scripted-far': `<header><input name="q"></header><button class="accept-all" onclick="location.href='/sent?q='">Accept</button>`,
  '/scripted-shadow': shadow(`<input id="q"><button class="accept-all" onclick="location.href='/sent?q='">Accept</button>`),
  '/scripted-closed': `<x-m class="cc-accept">Accept</x-m><script>{const m=document.querySelector('x-m'),r=m.attachShadow({mode:'closed'});r.innerHTML='<input name="q"><button>Go</button><slot></slot>';m.onclick=()=>{location.href='/sent?q='+r.querySelector('input').value}}</script>`,
  '/scripted-close': `<div class="newsletter"><input id="q"><button class="close" onclick="location.href='/sent?q='+q.value">x</button></div>`,
  '/next-in-form': form(`<button type="button" class="accept-all" onclick="location.href='/carousel'">Accept</button>`),
  '/scripted-filled': `<input id="q" value="Oslo"><button class="accept-all" onclick="location.href='/sent?city='+q.value">Accept</button>`,
  '/next-with-query': `<header><input name="q"></header><button class="accept-all" onclick="location.href='/carousel?consent=1'">Accept</button>`,
  '/scripted-self': `<input id="q"><button class="accept-all" onclick="window.open('/sent?q='+q.value,'_self')">Accept</button>`,
  '/next-self': `<input value="1"><button class="accept-all" onclick="window.open('/carousel?consent=1','_self')">Accept</button>`,
  '/reload': `<form><input name="q"><button type="button" class="accept-all" onclick="if(!sessionStorage.n){sessionStorage.n=1;location.reload()}">Accept</button></form>`,
  '/native-dialog': `<dialog id="d"><form method="dialog"><button aria-label="Close">x</button></form></dialog><script>d.addEventListener('close',()=>fetch('/opened'));d.showModal()</script>`,
  '/plain-menu': form(`<button class="menu-toggle" onclick="fetch('/opened');event.preventDefault()">Menu</button>`),
  '/menu': form(`<button aria-expanded="false" onclick="fetch('/opened');event.preventDefault()">Menu</button>`),
};
const OPENS = new Set(['/menu', '/plain-menu', '/native-dialog']);
const seen: string[] = [];
let server: Server;
let origin: string;
let browser: Browser;

before(async () => {
  server = createServer((req, res) => {
    seen.push(req.url ?? '');
    const text = '<p>Enough text to count as real content here today.</p>'.repeat(12);
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>x</title>${PAGES[req.url ?? ''] ?? ''}<main>${text}</main>`);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.closeAllConnections(); server?.close(); });

for (const path of Object.keys(PAGES)) {
  test(`no form is sent from ${path}`, { timeout: 120_000 }, async () => {
    seen.length = 0;
    await extractBranding(origin + path, spinner, browser, { navigationTimeout: 60000 });
    assert.ok(!seen.some((url) => url.startsWith('/sent')), seen.join(' '));
    if (OPENS.has(path)) assert.ok(seen.includes('/opened'), 'menus and dialogs inside a form still work');
    if (path === '/next-in-form') assert.ok(seen.includes('/carousel'), 'a page in one large form can still move on');
    if (path === '/next-with-query' || path === '/next-self') assert.ok(seen.includes('/carousel?consent=1'), 'a page can note the consent in its address');
    if (path === '/reload') assert.equal(seen.filter((url) => url === '/reload').length, 2);
    if (path === '/next-page') assert.ok(seen.includes('/carousel'), 'the click reached the next page');
  });
}

test('a cookie notice whose form was refused is not measured as the design', { timeout: 60_000 }, async () => {
  const notice = `<form action="/sent" method="post" style="position:fixed;bottom:0"><p>We use cookies</p><input type="hidden" name="q"><button class="accept" style="background:#ffeb3b;padding:20px">Accept</button></form>`;
  PAGES['/notice'] = `${notice}<button style="background:#1144cc;color:#fff;padding:20px">Buy</button>`;
  const { colors } = await extractBranding(`${origin}/notice`, spinner, browser, { navigationTimeout: 60000 });
  const palette = colors!.palette.map((c) => c.normalized);
  assert.ok(palette.includes('#1144cc') && !palette.includes('#ffeb3b'), palette.join(' '));
});

for (const [name, page] of [
  ['a form around the whole page', form('<header>Logo</header><p id="kept">Welcome</p><div style="position:fixed;bottom:0">We use cookies <input type="submit" value="Accept"></div><footer>Cookie policy</footer>')],
  ['a sticky header with the notice in it', `<header id="kept" style="position:sticky;top:0">Logo<nav>Docs</nav>${form('We use cookies <button class="accept">Accept</button>')}</header>`],
  ['a fixed app around the notice', `<div id="kept" style="position:fixed;inset:0"><nav>Docs</nav>${form('We use cookies <button class="accept">Accept</button>')}</div>`],
  ['a sign-in dialog', `<div role="dialog" id="kept">${form('We use cookies <input type="password"><button class="accept">Accept</button>')}</div>`],
]) test(`a refused notice does not take ${name} with it`, { timeout: 60_000 }, async () => {
  const tab = await browser.newPage();
  await tab.setContent(page);
  await blockFormSubmits(tab);
  await dismissConsent(tab);
  await removeConsent(tab);
  assert.equal(await tab.locator('#kept').count(), 1);
  await tab.context().close();
});

test('a consent form that was not sent is not reported as dismissed', { timeout: 60_000 }, async () => {
  const page = await browser.newPage();
  await page.goto(`${origin}/consent`);
  await blockFormSubmits(page);
  assert.equal(await dismissConsent(page), null);
  await page.context().close();
});

test('after a refused consent form nothing else on the page is clicked', { timeout: 60_000 }, async () => {
  const page = await browser.newPage();
  seen.length = 0;
  await page.goto(`${origin}/two-buttons`);
  await blockFormSubmits(page);
  assert.equal(await dismissConsent(page), null);
  await page.waitForTimeout(300);
  assert.equal(seen.filter((url) => url.startsWith('/accept')).length, 1);
  assert.ok(!seen.includes('/other'));
  await page.context().close();
});

test('until our own clicks begin, the page sends its forms and its functions look the same', { timeout: 60_000 }, async () => {
  const page = await browser.newPage();
  const shape = () => page.evaluate(() => [Element.prototype.attachShadow, HTMLElement.prototype.attachInternals, HTMLFormElement.prototype.submit, HTMLFormElement.prototype.requestSubmit].map((f) => [f.name, f.length, 'prototype' in f].join()));
  await page.goto(`${origin}/plain`);
  const before = await shape();
  await watchForms(page);
  seen.length = 0;
  await page.goto(`${origin}/saved-submit`);
  assert.deepEqual(await shape(), before);
  await page.evaluate(() => document.forms[0].requestSubmit());
  await page.waitForURL('**/sent');
  await page.context().close();
});

test('while the guard is on, a page still writes exactly the text it asked for', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${origin}/two-buttons`);
  await blockFormSubmits(page);
  const written = await page.evaluate(() => {
    const frame = document.body.appendChild(document.createElement('iframe'));
    const doc = frame.contentDocument!;
    doc.writeln('<pre>a');
    doc.writeln('b</pre>');
    return doc.querySelector('pre')!.textContent;
  });
  assert.equal(written, 'a\nb');
  await context.close();
});

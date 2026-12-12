import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { extractInputStyles } from '../lib/extractors/components.js';

let browser: Browser | null = null;
let launchError: unknown = null;
before(async () => { try { browser = await chromium.launch(); } catch (e) { launchError = e; } });
after(async () => { await browser?.close().catch(() => {}); });

test('inputs that share a style keep every type they cover', async (t) => {
  if (launchError) { t.skip(`chromium unavailable: ${launchError}`); return; }
  const p = await browser!.newPage();
  const style = 'border:1px solid #ccc;border-radius:6px;padding:8px;height:40px;box-sizing:border-box';
  await p.setContent(`<!doctype html><body><form>` +
    ['email', 'password', 'search', 'email'].map((type) => `<input type="${type}" style="${style}">`).join('') +
    `</form></body>`);
  const inputs = await extractInputStyles(p);
  await p.close();
  assert.equal(inputs.text.length, 1);
  assert.deepEqual(inputs.text[0].types, ['email', 'password', 'search']);
});

test('focus is measured on the focused field, not guessed from selectors', async (t) => {
  if (launchError) { t.skip(`chromium unavailable: ${launchError}`); return; }
  const p = await browser!.newPage();
  await p.setContent(`<!doctype html><style>
    .field { border: 1px solid rgb(200, 200, 200); outline: none; transition: border-color 300ms; }
    .field:focus { border-color: rgb(0, 0, 255); }
    .field.is-error:focus, .field:focus:invalid { color: rgb(255, 0, 0); }
  </style><body><input class="field" type="text" style="transition-duration: 2s" autofocus></body>`);
  await p.waitForFunction(() => document.activeElement?.tagName === 'INPUT');
  const [input] = (await extractInputStyles(p)).text;
  const stillFocused = await p.evaluate(() => document.activeElement?.tagName === 'INPUT');
  const inline = await p.evaluate(() => document.querySelector('input')?.getAttribute('style'));
  await p.close();
  assert.equal(input.states.default.border, '1px solid rgb(200, 200, 200)');
  assert.deepEqual(input.states.focus, { border: '1px solid rgb(0, 0, 255)' });
  assert.ok(stillFocused, 'the page keeps the focus it had');
  assert.equal(inline, 'transition-duration: 2s', 'the field keeps its own inline style');
});

test('a field whose focus changes nothing has no focus state', async (t) => {
  if (launchError) { t.skip(`chromium unavailable: ${launchError}`); return; }
  const p = await browser!.newPage();
  await p.setContent(`<!doctype html><style>input:focus { outline: none; }</style>
    <body><input type="text" style="border:1px solid #ccc;outline:none"></body>`);
  const [input] = (await extractInputStyles(p)).text;
  await p.close();
  assert.equal(input.states.focus, null);
});

test('a role=textbox without tabindex still gets its focus measured, and stays without one', async (t) => {
  if (launchError) { t.skip(`chromium unavailable: ${launchError}`); return; }
  const p = await browser!.newPage();
  await p.setContent(`<!doctype html><style>
    [role=textbox] { border: 1px solid rgb(200, 200, 200); outline: none; height: 32px; }
    [role=textbox]:focus { border-color: rgb(0, 0, 255); }
  </style><body><div role="textbox"></div></body>`);
  const [box] = (await extractInputStyles(p)).text;
  const tabindex = await p.evaluate(() => document.querySelector('[role=textbox]')?.getAttribute('tabindex'));
  await p.close();
  assert.deepEqual(box.states.focus, { border: '1px solid rgb(0, 0, 255)' });
  assert.equal(tabindex, null);
});

test('focus inside a shadow root goes back to the field that had it', async (t) => {
  if (launchError) { t.skip(`chromium unavailable: ${launchError}`); return; }
  const p = await browser!.newPage();
  await p.setContent(`<!doctype html><body><x-field></x-field><input type="text"></body>`);
  await p.evaluate(() => {
    const host = document.querySelector('x-field')!;
    host.attachShadow({ mode: 'open' }).innerHTML = '<input id="inner">';
    (host.shadowRoot!.getElementById('inner') as HTMLInputElement).focus();
  });
  await extractInputStyles(p);
  const restored = await p.evaluate(() => document.querySelector('x-field')!.shadowRoot!.activeElement?.id);
  await p.close();
  assert.equal(restored, 'inner');
});

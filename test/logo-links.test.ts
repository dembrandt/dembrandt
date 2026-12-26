import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { extractLogo } from '../lib/extractors/logo.js';

const mark = (id: string, attrs = '', width = 140) =>
  `<svg data-mark="${id}" ${attrs} width="${width}" height="32" viewBox="0 0 ${width} 32"><rect width="${width}" height="32"/></svg>`;
const github = `<a href="https://github.com/acme/kit" aria-label="Acme on GitHub">${mark('GITHUB', 'class="github-logo"', 32)}</a>`;
let browser: Browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function logoOf(url: string, header: string): Promise<string | null> {
  const page = await browser.newPage();
  try {
    await page.route('**/*', (route) => route.request().resourceType() === 'document'
      ? route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>t</title><header style="display:flex;height:64px">${header}<nav><a href="/a">Docs</a></nav></header>` })
      : route.abort());
    await page.goto(url);
    const { logo } = await extractLogo(page, url);
    return logo ? logo.markup?.match(/data-mark="(\w+)"/)?.[1] ?? 'other' : null;
  } finally { await page.close(); }
}

for (const [name, url, header, expected] of [
  ['a GitHub link is not the logo', 'https://acme.dev/', `<b>Acme</b>${github}`, null],
  ['the own logo stays next to a GitHub link', 'https://acme.dev/', `${mark('ACME', 'class="logo"')}${github}`, 'ACME'],
  ['a logo that opens the parent domain stays', 'https://www.tax.service.gov.uk/', `<a href="https://www.gov.uk/">${mark('CROWN', 'class="logo"')}</a>`, 'CROWN'],
  ['a logo that opens a one-letter domain stays', 'https://docs.x.com/', `<a href="https://x.com/">${mark('X', 'class="logo"')}</a>`, 'X'],
  ['a logo that opens the brand under another name stays', 'https://www.volkswagen.de/', `<a href="https://www.vw.com/">${mark('VW', 'class="logo"')}</a>`, 'VW'],
  ['a logo class on the link counts', 'https://www.volkswagen.de/', `<a class="logo" href="https://www.vw.com/">${mark('VW')}</a>`, 'VW'],
  ['a local copy keeps its logo', 'http://localhost:3000/', `<a class="logo" href="https://acme.com/" aria-label="Acme home">${mark('ACME')}</a>`, 'ACME'],
  ['a preview address keeps its logo', 'https://web-git-main-team.vercel.app/', `<a href="https://acme.com/" aria-label="Acme home">${mark('ACME')}</a>`, 'ACME'],
  ['a local copy keeps a logo that opens a github.io home', 'http://localhost:4000/', `<a class="logo" href="https://acme.github.io/" aria-label="Acme home">${mark('ACME')}</a>`, 'ACME'],
  ['a GitHub link on a hosted project site is not the logo', 'https://kit.vercel.app/', `<b>Kit</b>${github}`, null],
  ['a sponsor link with a logo class is not the logo', 'https://acme.dev/', `<b>Acme</b><a class="sponsor-logo" href="https://sponsor.com/">${mark('SPONSOR')}</a>`, null],
  ['a company keeps the logo of its own service', 'https://engineering.fb.com/', `<a class="logo" href="https://www.facebook.com/" aria-label="Facebook">${mark('FB')}</a>`, 'FB'],
  ['a link inside an SVG does not stop the search', 'https://acme.dev/', `${mark('ACME', 'class="logo"')}<svg width="99" height="30"><a href="https://partner.com/"><svg class="logo" width="90" height="30"><rect width="90" height="30"/></svg></a></svg>`, 'ACME'],
  ['an unnamed sponsor mark is not the logo', 'https://acme.dev/', `<b>Acme</b><a href="https://sponsor.com/">${mark('SPONSOR')}</a>`, null],
] as const) test(name, { timeout: 60_000 }, async () => { assert.equal(await logoOf(url, header), expected); });

test('a body class that mentions the header does not make a partner mark the logo', { timeout: 60_000 }, async () => {
  const body = `</header><script>document.body.className='has-fixed-header'</script><footer><a href="https://agency.com/">${mark('AGENCY', 'class="logo"')}</a></footer><header>`;
  assert.equal(await logoOf('https://acme.dev/', `<b>Acme</b>${body}`), null);
});

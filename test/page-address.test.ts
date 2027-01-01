import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { buildHTML } from '../lib/formatters/brand-guide.js';
import { generateConformanceMd } from '../lib/formatters/conformance-md.js';
import { toDtcgTokens } from '../lib/formatters/dtcg.js';
import { generateHtmlReport } from '../lib/formatters/html.js';
import { generateDesignMd } from '../lib/formatters/markdown.js';
import { generateShadcnRegistryItem, generateShadcnTheme } from '../lib/formatters/shadcn.js';
import { generateTailwindTheme } from '../lib/formatters/tailwind.js';
import { checkConformance } from '../lib/token-conformance.js';
import { pageAddress } from '../lib/page-address.js';

test('an address keeps its path and loses its query, fragment and login', () => {
  assert.equal(pageAddress('https://me:pw@example.com/app/@me?token=S#frag'), 'https://example.com/app/@me');
  assert.equal(pageAddress('https://example.com'), 'https://example.com');
});

const dir = new URL('./fixtures/extractions/', import.meta.url);
const page = JSON.parse(readFileSync(new URL(readdirSync(dir)[0], dir), 'utf8'));
const url = 'https://me:SECRET@example.com/app?token=SECRET#SECRET';
const result = { ...page, url, meta: { ...page.meta, requestedUrl: 'https://example.com/start?token=SECRET' } };

const EXPORTS: Record<string, () => string> = {
  'DESIGN.md': () => generateDesignMd(result),
  DTCG: () => JSON.stringify(toDtcgTokens(result)),
  Tailwind: () => generateTailwindTheme(result),
  'shadcn CSS': () => generateShadcnTheme(result),
  'shadcn JSON': () => generateShadcnRegistryItem(result),
  HTML: () => generateHtmlReport(result),
  'brand guide': () => buildHTML(result),
  conformance: () => generateConformanceMd(checkConformance(result, [])),
};
for (const [name, write] of Object.entries(EXPORTS)) {
  test(`${name} shows the page address without what its query holds`, () => {
    const text = write();
    assert.match(text, /https:\/\/example\.com\/app/);
    assert.doesNotMatch(text, /SECRET/);
  });
}

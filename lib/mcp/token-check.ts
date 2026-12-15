import { checkConformance, commitFromEnv, readTokenDocument } from '../token-conformance.js';
import type { ConformanceCategory } from '../token-conformance.js';
import type { BrandingResult } from '../types.js';
import type { Extraction } from './options.js';

export const MAX_TOKEN_DOCS = 20;
export const MAX_OFF_TOKEN_ROWS = 60;

type Doc = Parameters<typeof readTokenDocument>[0];

const NOT_A_RADIUS_OR_FONT_SIZE = /spac|gap|gutter|margin|padding|inset|width|height|breakpoint|container|grid|border|stroke|blur|siz(e|ing)/i;

/** A kind the documents hold no tokens for is named as unchecked: without a token, every value would read as a violation. */
export function tokenCheck(data: Extraction, input: Doc) {
  const docs = Array.isArray(input) ? input : [input];
  const read = docs.map((doc, i) => readTokenDocument(doc, docs.length === 1 ? 'tokens' : `tokens[${i}]`, docs));
  const empty = read.findIndex((tokens) => tokens.length === 0);
  if (empty !== -1) {
    return { error: `${docs.length === 1 ? 'tokens' : `tokens[${empty}]`} holds no colour or dimension tokens. Each token needs $type and $value; check the document with validate_dtcg.` };
  }
  const usable = read.flat().filter((t) => t.kind !== 'dimension' || !NOT_A_RADIUS_OR_FONT_SIZE.test(t.name));
  const report = checkConformance(data as BrandingResult, usable, { commit: commitFromEnv() });
  const kinds = Object.keys(report.categories) as ConformanceCategory[];
  const notChecked = kinds.filter((kind) => report.categories[kind].tokens === 0);
  const notMeasured = kinds.filter((kind) => !notChecked.includes(kind) && report.categories[kind].checked === 0);
  const rows = report.offToken.filter((row) => !notChecked.includes(row.category));
  return {
    url: report.url,
    offTokenCount: rows.length,
    categories: Object.fromEntries(kinds.filter((kind) => !notChecked.includes(kind)).map((kind) => [kind, report.categories[kind]])),
    ...(notChecked.length > 0 ? { notChecked: `No tokens of this kind were given: ${notChecked.join(', ')}` } : {}),
    ...(notMeasured.length > 0 ? { notMeasured: `The run holds no values of this kind, so they are neither on nor off token: ${notMeasured.join(', ')}` } : {}),
    offToken: rows.slice(0, MAX_OFF_TOKEN_ROWS),
    ...(rows.length > MAX_OFF_TOKEN_ROWS ? { truncated: `The ${MAX_OFF_TOKEN_ROWS} most used of ${rows.length}` } : {}),
  };
}

import { checkConformance, commitFromEnv, readTokenDocument } from '../token-conformance.js';
import type { ConformanceCategory, DesignToken } from '../token-conformance.js';
import type { BrandingResult } from '../types.js';
import type { Extraction } from './options.js';

export const MAX_TOKEN_DOCS = 20;
export const MAX_OFF_TOKEN_ROWS = 60;

type Doc = Parameters<typeof readTokenDocument>[0];

const OTHER_LENGTH = /spac|gap|gutter|margin|padding|inset|width|height|leading|tracking|letter-?spacing|breakpoint|container|grid|border|stroke|blur/i;
const MAX_NAMED = 10;

/** `spacing.text` and `text.lineHeight` read as font sizes by name, and are not. */
function isOtherLength({ kind, name, typed }: DesignToken): boolean {
  if (kind === 'fontSize') return !typed && !/(^|\.)font-?sizes?(\.|$)/i.test(name) && OTHER_LENGTH.test(name);
  return kind === 'dimension' && (OTHER_LENGTH.test(name) || /siz(e|ing)/i.test(name));
}

/** `typography.newsletter.size` is a font size, though no word the CLI looks for is in `typography`. */
const bySection = (t: DesignToken): DesignToken => (t.kind === 'dimension' && /typography.*(size$|\.sizes?\.)/i.test(t.name) ? { ...t, kind: 'fontSize' } : t);

const few = (names: string[]) => `${names.slice(0, MAX_NAMED).join(', ')}${names.length > MAX_NAMED ? ` and ${names.length - MAX_NAMED} more` : ''}`;

/** A kind the documents hold no tokens for is named as unchecked: without a token, every value would read as a violation. */
export function tokenCheck(data: Extraction, input: Doc) {
  const docs = Array.isArray(input) ? input : [input];
  const unreadable: string[] = [];
  const unread = new Set<number>();
  const name = (i: number) => (docs.length === 1 ? 'tokens' : `tokens[${i}]`);
  const read = docs.map((doc, i) => readTokenDocument(doc, name(i), docs, (token) => { unreadable.push(token); unread.add(i); }));
  const empty = read.flatMap((tokens, i) => (tokens.length === 0 ? [name(i)] : []));
  if (empty.length === docs.length && unreadable.length > 0) return { error: `No token could be read. Colours in a form or colour space this check does not know: ${few(unreadable)}.` };
  if (empty.length === docs.length) {
    return { error: `${docs.length === 1 ? 'tokens' : 'Every document'} holds no colour or dimension tokens. Each token needs $type and $value; check the document with validate_dtcg.` };
  }
  const skipped = read.flatMap((tokens, i) => (tokens.length === 0 && !unread.has(i) ? [name(i)] : []));
  const usable = read.flat().map(bySection).filter((t) => !isOtherLength(t));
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
    ...(skipped.length > 0 ? { skipped: `No colour or dimension tokens in: ${few(skipped)}` } : {}),
    ...(unreadable.length > 0 ? { unreadable: `Colours that could not be read, so a value may be off token only for that: ${few(unreadable)}` } : {}),
    ...(notMeasured.length > 0 ? { notMeasured: `The run holds no values of this kind, so they are neither on nor off token: ${notMeasured.join(', ')}` } : {}),
    offToken: rows.slice(0, MAX_OFF_TOKEN_ROWS),
    ...(rows.length > MAX_OFF_TOKEN_ROWS ? { truncated: `The ${MAX_OFF_TOKEN_ROWS} most used of ${rows.length}` } : {}),
  };
}

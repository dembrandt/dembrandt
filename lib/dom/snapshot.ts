import type { DomNode, DomRead } from './read.js';

const MAX_OTHERS = 4;
const MAX_OTHER_LINKS = 12;
const MIN_RUN = 3;
const UNPRINTABLE = /[\u007f-\u009f\u2028\u2029\ufffe\uffff]/g;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const needsQuotes = (s: string) => s === '' || /^[\s\-?:,[\]{}#&*!|>'"%@`~]|[\s:]$|: | #|[\u0000-\u001f]/.test(s) || s.search(UNPRINTABLE) >= 0
  || /^(true|false|null|yes|no|on|off|y|n|~|<<|=|[-+]?\.(inf|nan))$/i.test(s) || /^[-+]?\d[\d_]*(:[0-5]?\d)+(\.\d*)?$/.test(s) || /^\d{4}-\d\d?-\d\d?([Tt\s]|$)/.test(s) || /^0b/i.test(s) || /^[-+.\d][\d._eE+-]*$/.test(s) || /^0[xo]/i.test(s);
const cut = (s: string, n: number) => Array.from(s).slice(0, n).join('');
const escapeUnprintable = (c: string) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;
const q = (raw: string) => {
  const s = raw.replace(LONE_SURROGATE, '\ufffd');
  return needsQuotes(s) ? JSON.stringify(s).replace(UNPRINTABLE, escapeUnprintable) : s;
};

const shape = (n: DomNode | string): string => (typeof n === 'string' ? 'T'
  : `${n.t}|${Object.keys(n.a).sort().join(',')}|${n.k.map(shape).join(',')}`);

const texts = (n: DomNode | string): string[] => (typeof n === 'string' ? [n] : [n.a.alt, n.a.aria, ...n.k.flatMap(texts)].filter(Boolean));
const label = (n: DomNode) => texts(n).filter((t) => /[\p{L}\p{N}]/u.test(t)).sort((a, b) => b.length - a.length)[0];
const hrefs = (n: DomNode | string): string[] => (typeof n === 'string' ? [] : [n.a.href, ...n.k.flatMap(hrefs)].filter(Boolean));
const address = (n: DomNode) => { const all = [...new Set(hrefs(n))]; return all.length === 1 ? cut(all[0], 120) : ''; };
const entry = (n: DomNode) => {
  const [text, href] = [cut(label(n) ?? '', 60), address(n)];
  return text && href ? `${text} (${href})` : text || href;
};
const isSeparator = (n: DomNode | string) => typeof n !== 'string' && n.t === 'hr';

const bare = (n: DomNode) => (n.t === 'div' || n.t === 'span') && !Object.keys(n.a).length;

export function unwrap(n: DomNode): DomNode {
  const k = n.k.map((c) => (typeof c === 'string' ? c : unwrap(c))).filter((c) => typeof c === 'string' || !bare(c) || c.k.length);
  const only = k.length === 1 && typeof k[0] !== 'string' ? k[0] : null;
  return only && bare(n) ? { ...only, w: [...(n.w ?? []), n.t, ...(only.w ?? [])] } : { ...n, k };
}

const flat = (n: DomNode | string): string => (typeof n === 'string' ? n : n.k.map(flat).join(''));
const isGlyph = (c: DomNode | string) => typeof c !== 'string' && bare(c) && c.k.every((g) => typeof g === 'string' && Array.from(g).length <= 2);
const attrs = (n: DomNode) => JSON.stringify({ ...n.a, layers: undefined });

/** Text cut into one span per character, as a counter or a letter animation does, reads as the text. */
export function joinGlyphs(n: DomNode): DomNode {
  const k = n.k.map((c) => (typeof c === 'string' ? c : joinGlyphs(c)));
  if (k.length >= 3 && k.every(isGlyph)) { const t = k.map(flat).join('').replace(/\s+/g, ' ').trim(); return { ...n, k: t ? [t] : [] }; }
  return { ...n, k: k.filter((c) => typeof c === 'string' || !bare(c) || !c.k.every((s) => typeof s === 'string' && !s.trim())) };
}

/** Copies drawn over one another, for a blend or a transition, are one element in so many layers. */
export function stackLayers(n: DomNode): DomNode {
  const k: (DomNode | string)[] = [];
  for (const c of n.k.map((x) => (typeof x === 'string' ? x : stackLayers(x)))) {
    const prev = k.at(-1);
    if (typeof c !== 'string' && prev && typeof prev !== 'string' && prev.t === c.t && prev.b.join() === c.b.join() && flat(prev) === flat(c) && attrs(prev) === attrs(c)) {
      prev.a = { ...prev.a, layers: String(Number(prev.a.layers ?? 1) + 1) };
      continue;
    }
    k.push(c);
  }
  return { ...n, k };
}

export function groupRepeats(n: DomNode): DomNode {
  const k: (DomNode | string)[] = [];
  let run: { shape: string; items: (DomNode | string)[]; members: DomNode[]; between?: string } | null = null;
  let held: DomNode | null = null;
  const close = () => {
    if (run && run.members.length >= MIN_RUN) {
      const [first, ...rest] = run.members;
      const entries = rest.map(entry).filter(Boolean);
      const max = rest.every((m) => address(m) && texts(m).length <= 1) ? MAX_OTHER_LINKS : MAX_OTHERS;
      const others = [...entries.slice(0, max), ...(entries.length > max ? ['…'] : [])];
      first.a = { ...first.a, ...(run.between ? { between: run.between } : {}), repeat: String(run.members.length), ...(others.length ? { others: others.join(' | ') } : {}) };
      k.push(first);
    } else if (run) {
      k.push(...run.items);
    }
    if (held) k.push(held);
    run = null;
    held = null;
  };
  for (const child of n.k) {
    if (typeof child === 'string') { close(); k.push(child); continue; }
    if (run && !held && isSeparator(child)) { held = child; continue; }
    const g = groupRepeats(child);
    if (run && run.shape === shape(g)) {
      if (held) { run.items.push(held); run.between = held.t; held = null; }
      run.items.push(g);
      run.members.push(g);
      continue;
    }
    close();
    run = { shape: shape(g), items: [g], members: [g] };
  }
  close();
  return { ...n, k };
}

function head(n: DomNode): string {
  const { repeat, ...rest } = n.a;
  const attrs = Object.entries(rest).map(([k, v]) => `${k}=${k === 'others' ? v : cut(String(v).replace(/\s+/g, ' '), 120)}`);
  const skipped = n.w?.length ? `…${n.w.length > 1 ? n.w.length : ''}>` : '';
  return [`${skipped}${n.t}${repeat ? `*${repeat}` : ''}`, ...attrs].join(' ');
}

function lines(n: DomNode | string, pad: string, out: string[]): void {
  if (typeof n === 'string') { out.push(`${pad}- ${q(n)}`); return; }
  const key = q(head(n));
  if (!n.k.length) out.push(`${pad}- ${key}`);
  else if (n.k.length === 1 && typeof n.k[0] === 'string') out.push(`${pad}- ${key}: ${q(n.k[0])}`);
  else { out.push(`${pad}- ${key}:`); for (const k of n.k) lines(k, `${pad}  `, out); }
}

export interface RunMeta { snapshotId?: string; dembrandtVersion?: string; viewport?: { width: number; height: number } }

export function toDomYaml(snap: DomRead, run: RunMeta = {}): string {
  const out = ['format: 1', `url: ${q(snap.url)}`, 'meta:'];
  if (run.snapshotId) out.push(`  snapshotId: ${q(run.snapshotId)}`);
  if (run.dembrandtVersion) out.push(`  dembrandtVersion: ${q(run.dembrandtVersion)}`);
  if (run.viewport) out.push(`  viewport: { width: ${run.viewport.width}, height: ${run.viewport.height} }`);
  for (const [k, v] of Object.entries(snap.meta)) {
    if (v !== null && v !== '') out.push(`  ${k}: ${typeof v === 'number' || typeof v === 'boolean' ? v : q(String(v))}`);
  }
  out.push('dom:');
  if (snap.root) lines(groupRepeats(stackLayers(joinGlyphs(unwrap(snap.root)))), '  ', out);
  return `${out.join('\n')}\n`;
}

export interface DomNode {
  t: string;
  b: [number, number, number, number];
  a: Record<string, string>;
  w?: string[];
  k: (DomNode | string)[];
}

export interface DomRead {
  url: string;
  meta: { pageHeight: number; title: string; lang: string | null; description: string | null; metaViewport?: string | null; colorScheme?: string | null; canonical?: string | null; languages?: string | null; schema?: string | null; truncated?: true | null };
  root: DomNode | null;
}

export function readDom(): DomRead {
  const MAX_NODES = 6000;
  const SKIP = new Set(['script', 'style', 'noscript', 'template', 'link', 'meta', 'head', 'br', 'wbr']);
  const KEEP = new Set(['a', 'button', 'img', 'svg', 'input', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'nav', 'main', 'footer', 'section', 'aside', 'article', 'form', 'figure']);
  const SIDES = ['Top', 'Right', 'Bottom', 'Left'] as const;
  const paints = (s: CSSStyleDeclaration) => s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.backgroundImage !== 'none' || s.boxShadow !== 'none'
    || SIDES.some((k) => s[`border${k}Width`] !== '0px' && s[`border${k}Style`] !== 'none');
  const iconOf = (el: Element) => el.getAttribute('data-icon')
    ?? [...el.classList].find((c) => /^(lucide|feather|fa|icon|ph|tabler|bi)-/.test(c)) ?? el.querySelector('use')?.getAttribute('href');

  const attrsOf = (el: Element, tag: string, s: CSSStyleDeclaration): Record<string, string> => {
    const attrs: Record<string, string> = {};
    const href = el.getAttribute('href');
    if (tag === 'a' && href) attrs.href = href;
    if (tag === 'img') {
      const img = el as HTMLImageElement;
      attrs.src = img.currentSrc || img.getAttribute('src') || '';
      if (img.alt) attrs.alt = img.alt;
    }
    if (tag === 'svg') { const icon = iconOf(el); if (icon) attrs.icon = icon; }
    if (tag === 'select') {
      const sel = el as HTMLSelectElement;
      const label = (o: HTMLOptionElement) => o.text.replace(/\s+/g, ' ').trim();
      attrs.options = String(sel.options.length);
      if (sel.selectedOptions[0]) attrs.selected = label(sel.selectedOptions[0]);
      attrs.first = [...[...sel.options].slice(0, 5).map(label), ...(sel.options.length > 5 ? ['…'] : [])].join(' | ');
    }
    const bg = /url\(["']?([^"')]+)/.exec(s.backgroundImage)?.[1];
    if (bg && !bg.startsWith('data:')) attrs.bg = bg;
    const kind = el.getAttribute('placeholder') ?? el.getAttribute('type');
    if (['input', 'textarea', 'select', 'button'].includes(tag) && kind && !(tag === 'button' && kind === 'button')) attrs.in = kind;
    const aria = el.getAttribute('aria-label') || (el.textContent?.trim() ? null : el.getAttribute('title'));
    if (aria) attrs.aria = aria;
    const role = el.getAttribute('role');
    if (role) attrs.role = role;
    if ((tag === 'a' || tag === 'button' || role === 'button') && el.querySelector('h1, h2, h3, h4, h5, h6, p')) attrs.click = 'card';
    return attrs;
  };

  const childrenOf = (el: Element): Node[] => {
    if (el.localName === 'slot') {
      const assigned = (el as HTMLSlotElement).assignedNodes({ flatten: true });
      return assigned.length ? assigned : [...el.childNodes];
    }
    return [...(el.shadowRoot ?? el).childNodes];
  };

  let nodes = 0;
  const walk = (el: Element): DomNode | null => {
    if (++nodes > MAX_NODES) return null;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return null;
    const r = el.getBoundingClientRect();
    const tag = el.localName;
    const kids: (DomNode | string)[] = [];
    if (tag !== 'svg' && tag !== 'select') {
      for (const n of childrenOf(el)) {
        if (n.nodeType === 3) { const t = (n.textContent ?? '').replace(/\s+/g, ' ').trim(); if (t) kids.push(t); }
        else if (n.nodeType === 1 && !SKIP.has((n as Element).localName)) { const k = walk(n as Element); if (k) kids.push(k); }
      }
    }
    const holdsElements = kids.some((c) => typeof c !== 'string');
    if (el !== document.body && !holdsElements && (r.width < 1 || r.height < 1 || (r.width <= 1 && r.height <= 1))) return null;
    const attrs = attrsOf(el, tag, s);
    if (tag === 'span' && !kids.length && !Object.keys(attrs).length && /^\s+$/.test(el.textContent ?? '')) kids.push(' ');
    const only = kids.length === 1 && typeof kids[0] === 'object' ? kids[0] : null;
    if (only && !paints(s) && !Object.keys(attrs).length && !KEEP.has(tag)
      && Math.abs(only.b[2] - Math.round(r.width)) <= 1 && Math.abs(only.b[3] - Math.round(r.height)) <= 1) return { ...only, w: [tag, ...(only.w ?? [])] };
    return { t: tag, b: [Math.round(r.left + scrollX), Math.round(r.top + scrollY), Math.round(r.width), Math.round(r.height)], a: attrs, k: kids };
  };
  const root = walk(document.body);
  const meta = {
    pageHeight: document.documentElement.scrollHeight, title: document.title, lang: document.documentElement.lang || null,
    description: document.querySelector('meta[name="description"]')?.getAttribute('content') ?? null,
    metaViewport: document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? null,
    colorScheme: document.querySelector('meta[name="color-scheme"]')?.getAttribute('content') ?? null,
    canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null,
    languages: [...new Set([...document.querySelectorAll('link[rel="alternate"][hreflang]')].map((l) => l.getAttribute('hreflang')).filter(Boolean))].join(', ') || null,
    schema: [...new Set([...document.querySelectorAll('script[type="application/ld+json"]')].flatMap((s) => {
      const types = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(types) : v && typeof v === 'object'
        ? [...[(v as Record<string, unknown>)['@type']].flat().filter((t): t is string => typeof t === 'string'), ...types((v as Record<string, unknown>)['@graph'])] : []);
      try { return types(JSON.parse(s.textContent ?? '')); } catch { return []; }
    }))].join(', ') || null,
    truncated: nodes > MAX_NODES ? true as const : null,
  };
  return { url: location.href, meta, root };
}

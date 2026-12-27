import { PAINTED } from './painted.js';
import { contrastRatio, convertColor, deltaE, relativeLuminance } from '../colors.js';
import type { CssVariable } from '../types.js';

/** Reads the painted colours of the page, and with `withParts` also those inside the site's own web components. */
function readColors(page, withParts: boolean) {
  return page.evaluate((withParts) => {
    const _canvas = document.createElement('canvas');
    _canvas.width = _canvas.height = 1;
    const _ctx = _canvas.getContext('2d');
    const _colorMemo = new Map();

    // Chromium serialises computed styles that pass through modern colour
    // functions (Tailwind v4 opacity modifiers compile to color-mix in oklab)
    // as oklab()/oklch()/color() strings. Rewrite them to legacy rgb()/rgba()
    // once, at the read boundary, so every downstream consumer sees one
    // grammar and alpha survives (GitHub #149). The alpha is parsed textually
    // and the opaque remainder resolved through canvas, because getImageData
    // on a semi-transparent fill round-trips through premultiplication and
    // corrupts the channels.
    const _modernColorRe = /^(?:oklab|oklch|lab|lch|hwb|color|color-mix)\(/i;
    const _legacyMemo = new Map();
    function toLegacy(color) {
      if (!color || typeof color !== 'string') return color;
      const str = color.trim();
      if (!_modernColorRe.test(str)) return color;
      if (_legacyMemo.has(str)) return _legacyMemo.get(str);
      let result = color;
      if (_ctx) {
        let alpha = 1;
        let opaque = str;
        const am = str.match(/\/\s*([\d.]+%?)\s*\)$/);
        if (am) {
          alpha = am[1].endsWith('%') ? parseFloat(am[1]) / 100 : parseFloat(am[1]);
          opaque = str.slice(0, str.lastIndexOf('/')).trimEnd() + ')';
        }
        try {
          // Sentinel detects parse failure: an invalid assignment leaves
          // fillStyle untouched.
          _ctx.fillStyle = '#010203';
          _ctx.fillStyle = opaque;
          if (_ctx.fillStyle !== '#010203') {
            _ctx.clearRect(0, 0, 1, 1);
            _ctx.fillRect(0, 0, 1, 1);
            const [r, g, b] = _ctx.getImageData(0, 0, 1, 1).data;
            result = alpha >= 1
              ? `rgb(${r}, ${g}, ${b})`
              : `rgba(${r}, ${g}, ${b}, ${Math.round(alpha * 1000) / 1000})`;
          }
        } catch (e) {
          result = color;
        }
      }
      _legacyMemo.set(str, result);
      return result;
    }

    function normalizeColor(color) {
      color = toLegacy(color);
      if (_colorMemo.has(color)) return _colorMemo.get(color);
      let result;
      const rgbaMatch = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (rgbaMatch) {
        const alpha = rgbaMatch[4] !== undefined ? parseFloat(rgbaMatch[4]) : 1;
        if (alpha < 0.05) { result = color.toLowerCase(); _colorMemo.set(color, result); return result; }
        const r = parseInt(rgbaMatch[1]).toString(16).padStart(2, "0");
        const g = parseInt(rgbaMatch[2]).toString(16).padStart(2, "0");
        const b = parseInt(rgbaMatch[3]).toString(16).padStart(2, "0");
        result = `#${r}${g}${b}`;
      } else {
        const shortHex = color.match(/^#([0-9a-f]{3})$/i);
        if (shortHex) {
          const [, h] = shortHex;
          result = `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`.toLowerCase();
        } else if (/^#[0-9a-f]{6}$/i.test(color)) {
          result = color.toLowerCase();
        } else if (/^#[0-9a-f]{8}$/i.test(color)) {
          result = color.toLowerCase().slice(0, 7);
        } else if (_ctx) {
          try {
            _ctx.clearRect(0, 0, 1, 1);
            _ctx.fillStyle = 'rgba(0,0,0,0)';
            _ctx.fillStyle = color;
            _ctx.fillRect(0, 0, 1, 1);
            const [r, g, b, a] = _ctx.getImageData(0, 0, 1, 1).data;
            result = a === 0 ? color.toLowerCase() : `#${r.toString(16).padStart(2,'0')}${g.toString(16).padStart(2,'0')}${b.toString(16).padStart(2,'0')}`;
          } catch (e) {
            result = color.toLowerCase();
          }
        } else {
          result = color.toLowerCase();
        }
      }
      _colorMemo.set(color, result);
      return result;
    }

    function colorAlpha(color) {
      if (!color) return 1;
      const m = color.match(/rgba?\(\d+,\s*\d+,\s*\d+,\s*([\d.]+)\)/);
      return m ? parseFloat(m[1]) : 1;
    }

    function colorLightness(color) {
      if (!color) return 0;
      const m = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (!m) return 0;
      const r = parseInt(m[1]) / 255, g = parseInt(m[2]) / 255, b = parseInt(m[3]) / 255;
      return (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
    }

    // HSL saturation of an opaque hex, with near-black/near-white forced to 0.
    // Used both for the primary fallback and the near-neutral primary override.
    function chroma(hex) {
      if (!hex || !hex.startsWith('#')) return 0;
      const r = parseInt(hex.slice(1, 3), 16) / 255;
      const g = parseInt(hex.slice(3, 5), 16) / 255;
      const b = parseInt(hex.slice(5, 7), 16) / 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const l = (max + min) / 2;
      if (max === min) return 0;
      const s = l > 0.5 ? (max - min) / (2 - max - min) : (max - min) / (max + min);
      if (l < 0.08 || l > 0.92) return 0;
      return s;
    }

    // HSL hue in degrees [0,360) from an opaque hex; -1 for achromatic colours.
    // Used to keep the accent token on a genuinely different hue from primary.
    function hueOf(hex) {
      if (!hex || !hex.startsWith('#')) return -1;
      const r = parseInt(hex.slice(1, 3), 16) / 255;
      const g = parseInt(hex.slice(3, 5), 16) / 255;
      const b = parseInt(hex.slice(5, 7), 16) / 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const d = max - min;
      if (d === 0) return -1;
      let h;
      if (max === r) h = (((g - b) / d) % 6 + 6) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      return h < 0 ? h + 360 : h;
    }
    function hueDistance(a, b) {
      const diff = Math.abs(a - b) % 360;
      return diff > 180 ? 360 - diff : diff;
    }

    // "primary" qualified by a rendering role names a slot on a surface — the
    // text on the primary button, a border — not the brand primary itself.
    const ROLE_QUALIFIED_PRIMARY =
      /(?:foreground|fg|text|ink|label|caption|border|outline|ring|divider|icon|placeholder|muted|hover|active|disabled)[-_ ]?primary|primary[-_ ]?(?:foreground|fg|text|ink|label|border|outline|ring|icon|content|hover|active|disabled)/;

    function isRoleQualified(context) {
      return ROLE_QUALIFIED_PRIMARY.test(context);
    }

    function isValidColorValue(value) {
      if (!value) return false;
      if (value.includes("calc(") || value.includes("clamp(") || value.includes("var(")) {
        return /#[0-9a-f]{3,6}|rgba?\(|hsla?\(/i.test(value);
      }
      // Modern colour functions are valid iff they resolve; toLegacy returns
      // the input unchanged when parsing fails.
      if (_modernColorRe.test(value.trim())) return toLegacy(value) !== value;
      return /^(#[0-9a-f]{3,8}|rgba?\(|hsla?\(|[a-z]+)/i.test(value);
    }

    const colorMap = new Map();
    const occurrenceMap = new Map<string, { hex: string; paints: string; slot: string; count: number; area: number }>();
    const SLOT_ROLES: Record<string, string> = {
      dialog: 'dialog', alertdialog: 'dialog', navigation: 'nav', banner: 'header',
      contentinfo: 'footer', complementary: 'aside', main: 'main',
    };
    const SLOT_TAGS: Record<string, string> = { DIALOG: 'dialog', NAV: 'nav', HEADER: 'header', FOOTER: 'footer', ASIDE: 'aside', MAIN: 'main' };
    const LANDMARK = 'dialog, nav, header, footer, aside, main, [role="dialog"], [role="alertdialog"], [role="navigation"], [role="banner"], [role="contentinfo"], [role="complementary"], [role="main"]';
    const slotOf = (el: Element) => {
      for (let n = el.closest(LANDMARK); n; n = n.parentElement?.closest(LANDMARK) ?? null) {
        const role = SLOT_ROLES[n.getAttribute('role') || ''];
        if (role) return role;
        const sectioned = (n.tagName === 'HEADER' || n.tagName === 'FOOTER') && n.parentElement?.closest('article, aside, main, nav, section');
        if (!sectioned) return SLOT_TAGS[n.tagName];
      }
      return 'body';
    };
    const semanticColors: Record<string, string> = {};
    let primaryRule: string | null = null;
    const cssVariables: Record<string, { value: string; scope: 'root' | 'body' }> = {};

    const domain = window.location.hostname;
    const declared = new Map<string, { value: string; scope: 'root' | 'body' }>();
    for (const scope of ['root', 'body'] as const) {
      const el = scope === 'root' ? document.documentElement : document.body;
      if (!el) continue;
      const cs = getComputedStyle(el);
      for (let i = 0; i < cs.length; i++) {
        if (!cs[i].startsWith("--")) continue;
        const value = cs.getPropertyValue(cs[i]).trim();
        if (declared.get(cs[i])?.value === value) continue;
        declared.set(cs[i], { value, scope });
      }
    }

    for (const [prop, { value, scope }] of declared) {
      if (prop.startsWith("--wp--preset")) continue;
      if (
        prop.startsWith("--el-") || prop.startsWith("--p-") ||
        prop.startsWith("--chakra-") || prop.startsWith("--mantine-") ||
        prop.startsWith("--ant-") || prop.startsWith("--bs-") ||
        prop.startsWith("--swiper-") || prop.startsWith("--rsbs-") ||
        prop.startsWith("--toastify-") || prop.startsWith("--cmplz")
      ) continue;
      if (prop.includes("--system-") || prop.includes("--default-")) continue;
      if (prop.includes("--cc-") && !domain.includes("cookie") && !domain.includes("consent")) continue;

      const nonColorUtilities = [
        '--tw-ring-offset-width', '--tw-ring-offset', '--tw-shadow', '--tw-blur',
        '--tw-brightness', '--tw-contrast', '--tw-grayscale', '--tw-hue-rotate',
        '--tw-invert', '--tw-saturate', '--tw-sepia', '--tw-drop-shadow',
        '--tw-translate-x', '--tw-translate-y', '--tw-translate-z',
        '--tw-rotate', '--tw-skew-x', '--tw-skew-y',
        '--tw-scale-x', '--tw-scale-y', '--tw-scale-z',
        '--tw-gradient-from-position', '--tw-gradient-via-position', '--tw-gradient-to-position',
        '--tw-divide-', '--tw-space-', '--bs-gutter', '--bs-border-spacing'
      ];
      if (nonColorUtilities.some(pattern => prop.includes(pattern))) continue;

      // Non-brand semantic/status/noise custom properties. A marketing brand
      // book is visual identity, not a status system, so errors/warnings,
      // competitor colours and incidental UI noise are excluded.
      const nonBrandNames = /(competitor|fuel|error|danger|destructive|invalid|warning|success|info|alert|notice|disabled|placeholder|skeleton|shimmer|scrim|overlay|backdrop|tooltip)/;
      if (nonBrandNames.test(prop)) continue;

      // Framework default-theme dumps: sites ship the entire Tailwind/Panda
      // default palette as --colors-<hue>-<shade> custom properties (e.g.
      // --colors-red-500). These are framework defaults, not brand tokens, so
      // they never belong in a brand book. Brand-named tokens (--accent-color-*,
      // --green-scale-*, --hero-background-*) do not match and are kept.
      const frameworkPalette = /^--(?:tw-)?colors?-(?:slate|gray|grey|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|\d00|950)$/;
      if (frameworkPalette.test(prop)) continue;
      if (/^--(?:tw-)?colors?-(?:transparent|current|black|white|inherit)$/.test(prop)) continue;

      if (!value.match(/^(#|rgb|hsl|hwb|color\(|color-mix\(|oklab\(|oklch\(|lab\(|lch\()/i)) continue;
      if (
        value.includes("color.adjust(") || value.includes("rgba(0, 0, 0, 0)") ||
        value.includes("rgba(0,0,0,0)") || value.includes("lighten(") ||
        value.includes("darken(") || value.includes("saturate(")
      ) continue;

      if (isValidColorValue(value)) cssVariables[prop] = { value, scope };
    }

    // Declared custom properties carry brand-token provenance: the author
    // named these colours deliberately. They outweigh ad-hoc computed colours in
    // ranking, are never treated as structural, and are preferred as primary.
    const tokenNames = new Map<string, string[]>();
    for (const [name, v] of Object.entries(cssVariables)) {
      const n = normalizeColor(v.value);
      if (typeof n === 'string' && /^#[0-9a-f]{6}$/.test(n)) tokenNames.set(n, [...(tokenNames.get(n) || []), name]);
    }
    const tokenHexes = new Set(tokenNames.keys());
    const forData = (hex) => tokenHexes.has(hex) && tokenNames.get(hex).every((name) => /(^|-)(charts?|syntax|diff|graph|series)(-|$)/i.test(name));

    const rootOf = (el: Element): ShadowRoot | null => {
      try { return el.localName.includes('-') && el.shadowRoot instanceof ShadowRoot ? el.shadowRoot : null; } catch { return null; }
    };
    const NOT_SITE = ['cookie', 'consent', 'gdpr', 'privacy', 'usercentrics', 'trustarc', 'truste', 'didomi', 'onetrust', 'chat', 'messenger', 'captcha', 'feedback', 'survey']
      .flatMap((word) => [`[class*="${word}" i]:not(html, body)`, `[id*="${word}" i]:not(html, body)`]).join();
    const notSite = (el: Element) => !!el.closest(NOT_SITE) || /cookie|consent|gdpr|privacy|usercentrics|didomi|chat|messenger|captcha|feedback|survey|^cmp-/.test(el.localName);
    const hosts = new Map<Element, ShadowRoot>();
    const enter = (root: Document | ShadowRoot) => root.querySelectorAll('*').forEach((el) => {
      const inner = rootOf(el);
      if (!inner || hosts.has(el) || notSite(el)) return;
      hosts.set(el, inner);
      enter(inner);
    });
    enter(document);
    // A design system brings many components under one prefix. A widget from elsewhere brings one or two.
    const family = (el: Element) => el.localName.split('-')[0];
    const kinds = new Map<string, Set<string>>();
    for (const el of hosts.keys()) kinds.set(family(el), (kinds.get(family(el)) ?? new Set()).add(el.localName));
    const parts = [...hosts].filter(([el]) => kinds.get(family(el))!.size >= 3).flatMap(([, root]) => [...root.querySelectorAll('*')]);

    const pageElements = [...document.querySelectorAll('*')];
    const elements = withParts ? pageElements.concat(parts) : pageElements;
    const totalElements = elements.length;
    const ctaPrimaryMap = new Map(); // normalized hex → original color for CTA backgrounds
    // Black and white CTA fills never compete with a chromatic candidate.
    const ctaNeutralMap = new Map();

    // Mirror of CONTEXT_SCORES (lib/extractors/color-heuristics.ts) — kept inline
    // because page.evaluate runs in an isolated realm and cannot import. Card /
    // section / input / badge families lift colours on repeated content surfaces
    // above the structural-noise threshold.
    const contextScores = {
      logo: 5, brand: 5, primary: 4, cta: 4, hero: 3, button: 3,
      card: 2, section: 2, feature: 2, panel: 2, input: 2, badge: 2, chip: 2,
      footer: 2, link: 2, header: 2, nav: 1,
    };
    // Mirror of ANCESTOR_LIFT_MAX (color-heuristics.ts): only keywords at or
    // below this weight may lift a colour via an ANCESTOR's context.
    const ancestorLiftMax = 2;

    // Colours that appear only via status/feedback or warm-utility classes are
    // not brand identity unless declared as a token or used as a CTA background.
    // The semantic words cover Bootstrap (text-danger), MUI (Mui-error),
    // Bulma (is-danger) and similar conventions; the second branch covers
    // Tailwind's numbered warm utilities (text-red-600) that carry no word.
    // Mirror of STATUS_CONTEXT_SOURCE (lib/extractors/color-heuristics.ts).
    // "badge" intentionally removed: brand badges/pills are real brand colour;
    // genuine status badges are warm-hued and caught by the numbered branch.
    const statusContext = /\b(error|danger|destructive|invalid|warning|success|alert|notice|sale|discount|toast|notification)\b|(?:text|bg|border|ring|fill|stroke|from|to|via|divide|outline|decoration|accent|caret)-(?:red|rose|orange|amber|yellow)-\d/;

    const colorLiteralRe = /^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\)|(?:oklch|oklab|lch|lab|hwb)\([^)]*\))$/i;

    const BUTTON_BOX = { minHeight: 28, maxHeight: 80, minWidth: 64, maxWidth: 480 };

    function isOpaque(color: string) {
      return !!color && color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent' && colorAlpha(color) >= 0.7;
    }

    function isButtonBox(el: Element, rect: DOMRect) {
      return (el.tagName === 'A' || el.getAttribute('role') === 'button') && (el.textContent || '').trim() !== '' &&
        rect.height >= BUTTON_BOX.minHeight && rect.height <= BUTTON_BOX.maxHeight &&
        rect.width >= BUTTON_BOX.minWidth && rect.width <= BUTTON_BOX.maxWidth;
    }

    function pseudoFill(el: Element): string | undefined {
      return ['::before', '::after'].map((p) => toLegacy(getComputedStyle(el, p).backgroundColor)).find(isOpaque);
    }

    // Boxes of one size in many different fills are a chart of colours, wherever each one sits in the tree.
    // No colour stands out in a chart. Links and buttons are used, not shown.
    const pressed = (el: Element) => !!el.closest('a, button, [role="button"]') || /(^|\s)([Bb]tn|[Bb]utton|[Cc]ta|BTN|BUTTON|CTA)(?![a-z])/.test(el.getAttribute('class') ?? '');
    const boxKey = (el: Element, rect: DOMRect) => `${el.tagName} ${Math.round(rect.width)} ${Math.round(rect.height)}`;
    const boxFills = new Map<string, Map<string, number>>();
    for (const el of elements) {
      const fill = getComputedStyle(el).backgroundColor;
      if (!isOpaque(toLegacy(fill)) || pressed(el)) continue;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const fills = boxFills.get(boxKey(el, rect)) ?? new Map<string, number>();
      boxFills.set(boxKey(el, rect), fills.set(fill, (fills.get(fill) ?? 0) + 1));
    }
    const charts = new Set([...boxFills].filter(([, fills]) => {
      const uses = [...fills.values()];
      const count = uses.reduce((sum, n) => sum + n, 0);
      return uses.length >= 10 && uses.length * 3 >= count && Math.max(...uses) <= Math.max(2, count * 0.15);
    }).map(([key]) => key));
    const inColorChart = (el: Element, rect: DOMRect) => charts.size > 0 && charts.has(boxKey(el, rect)) && !pressed(el);

    // A crowd of equal dots is one decoration: it weighs as one use when the primary is chosen.
    const isCrowdDot = (el: Element, rect: DOMRect, fill: string) => rect.width <= 12 && rect.height <= 12 && !pressed(el) &&
      (boxFills.get(boxKey(el, rect))?.get(fill) ?? 0) > 20;
    const crowdDots = new Map<string, number>();
    const weight = ({ normalized, count }: { normalized: string; count: number }) => count - Math.max(0, (crowdDots.get(normalized) ?? 0) - 1);

    // A palette being documented is not a palette being used. Swatch strips,
    // colour labels and code samples paint real pixels that carry no brand
    // intent, and any docs or style-guide page renders them.
    function isColorSample(el: Element, rect: DOMRect) {
      if (el.closest('code, pre, samp, kbd')) return true;
      // Leaves only: textContent on every node of a deep page is quadratic, and
      // a swatch label is never a wrapper.
      if (el.children.length === 0 && colorLiteralRe.test((el.textContent || '').trim())) return true;

      if (rect.width > 200 || rect.height > 200 || !el.parentElement || el.parentElement.children.length > 300) return false;

      // A small solid block beside text that is nothing but a colour value is a
      // swatch wherever the two sit in the tree. The sibling run below only sees
      // a strip under one parent, and documentation far more often lists one
      // swatch per row next to the hex it names (DEM-253).
      if (rect.width <= 64 && rect.height <= 64 && colorAlpha(toLegacy(getComputedStyle(el).backgroundColor)) >= 0.9) {
        for (const sib of Array.from(el.parentElement.children)) {
          if (sib === el) continue;
          if (sib.children.length === 0 && colorLiteralRe.test((sib.textContent || '').trim())) return true;
        }
      }

      const siblings: Element[] = Array.from(el.parentElement.children);
      if (siblings.length < 4) return false;
      const fills = new Set();
      for (const sib of siblings) {
        const sibRect = sib.getBoundingClientRect();
        if (Math.abs(sibRect.width - rect.width) > 1 || Math.abs(sibRect.height - rect.height) > 1) return false;
        const fill = toLegacy(getComputedStyle(sib).backgroundColor);
        if (colorAlpha(fill) < 0.9) return false;
        fills.add(normalizeColor(fill));
      }
      // Every block a different opaque fill is a swatch strip; a row of cards
      // shares one.
      return fills.size === siblings.length;
    }

    elements.forEach((el) => {
      const computed = getComputedStyle(el);
      if (computed.display === "none" || computed.visibility === "hidden" || computed.opacity === "0") return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      if (isColorSample(el, rect)) return;

      // A skip link waits in a box of one pixel or outside the page.
      const around = [el, el.parentElement, el.parentElement?.parentElement].filter((n) => n && /absolute|fixed/.test(getComputedStyle(n).position));
      const outOfSight = around.some((n) => n.clientWidth === 1 && n.clientHeight === 1 && getComputedStyle(n).overflow !== 'visible') ||
        around.length > 0 && el.matches('a[href^="#"]') && (rect.right + scrollX <= 0 || rect.bottom + scrollY <= 0);
      const bgColor = outOfSight || inColorChart(el, rect) ? 'rgba(0, 0, 0, 0)' : toLegacy(computed.backgroundColor);
      // `color` inherits, so a wrapper that paints no text still reports one —
      // and for an unstyled <a> that is the browser's default link blue, which
      // then outranks the brand. Read the text colour only off elements that
      // actually render text.
      const paintsText = Array.from(el.childNodes).some(
        (n) => n.nodeType === 3 && (n.textContent || "").trim() !== ""
      );
      const textColor = paintsText ? toLegacy(computed.color) : "";
      // Same trap on the border: an unset border-color resolves to currentColor,
      // so every element reports one whether or not a border is drawn.
      const borderColor = [...new Set([
        [computed.borderTopWidth, computed.borderTopColor], [computed.borderRightWidth, computed.borderRightColor],
        [computed.borderBottomWidth, computed.borderBottomColor], [computed.borderLeftWidth, computed.borderLeftColor],
      ].filter(([w]) => parseFloat(w) > 0).map(([, color]) => toLegacy(color)))].join(" ");

      const context = (
        (el.getAttribute('class') || '') + " " + el.id + " " +
        (el.getAttribute('data-tracking-linkid') || '') + " " +
        (el.getAttribute('data-cta') || '') + " " +
        (el.getAttribute('data-component') || '') + " " +
        el.tagName
      ).toLowerCase();

      let score = 1;
      for (const [keyword, weight] of Object.entries(contextScores)) {
        if (context.includes(keyword)) score = Math.max(score, weight);
      }
      // Real anchors and buttons carry brand intent even when their class names
      // don't contain "link"/"button". Score by tag so chromatic link/CTA text
      // colours aren't later discarded as structural noise (e.g. a plain styled
      // <a> link colour the heuristic would otherwise drop).
      if (el.tagName === 'A') score = Math.max(score, contextScores.link);
      if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button') score = Math.max(score, contextScores.button);

      // Deep-nested brand colours: lift via ANCESTOR context (card/section/
      // footer/nav/...) at a capped weight when the element's own context is
      // silent. Median labelled brand-colour xpath depth is ~10, so own-class
      // scoring alone misses content buried inside a labelled wrapper. Mirror of
      // ancestorLiftScore (color-heuristics.ts): bounded to 4 hops, only weights
      // <= ancestorLiftMax, and only when own score is still baseline — so cost
      // stays low and already-branded elements are never altered.
      if (score <= ancestorLiftMax) {
        let lift = 0;
        let node = el.parentElement;
        for (let hop = 0; hop < 4 && node && lift < ancestorLiftMax; hop++) {
          const actx = (String(node.className || "") + " " + (node.id || "")).toLowerCase();
          for (const [keyword, weight] of Object.entries(contextScores)) {
            if (weight > ancestorLiftMax) continue;
            if (actx.includes(keyword)) lift = Math.max(lift, Math.min(weight, ancestorLiftMax));
          }
          node = node.parentElement;
        }
        if (lift > score) score = lift;
      }

      const isStatus = statusContext.test(context);

      const buttonBox = !outOfSight && isButtonBox(el, rect);
      const ctaFill = isOpaque(bgColor) || !buttonBox ? bgColor : pseudoFill(el) ?? bgColor;
      const ctaShaped = (context.includes('button') || context.includes('btn') || context.includes('cta') || buttonBox) &&
        isOpaque(ctaFill);
      const isCta = ctaShaped && !el.matches('a[aria-current]:not([aria-current="false"])') &&
        ctaFill !== 'rgb(255, 255, 255)' && ctaFill !== 'rgb(0, 0, 0)' && ctaFill !== 'rgb(239, 239, 239)';
      if (ctaShaped && (ctaFill === 'rgb(0, 0, 0)' || ctaFill === 'rgb(255, 255, 255)')) {
        const n = normalizeColor(ctaFill);
        if (n) { const e = ctaNeutralMap.get(n) || { original: ctaFill, count: 0 }; e.count++; ctaNeutralMap.set(n, e); }
      }

      if (isCta) {
        score = Math.max(score, 25);
        // CTA background is a strong primary signal — count occurrences
        const ctaNorm = normalizeColor(ctaFill);
        if (ctaNorm) {
          const existing = ctaPrimaryMap.get(ctaNorm) || { original: ctaFill, count: 0 };
          existing.count++;
          ctaPrimaryMap.set(ctaNorm, existing);
        }
      }

      function extractColorsFromValue(colorValue) {
        if (!colorValue) return [];
        // Functional notations are matched whole (so color(srgb ...) cannot
        // leak a bare `srgb` token) and rewritten to legacy form; anything
        // that fails to resolve is dropped by the modern-form filter below.
        const colorRegex = /((?:oklab|oklch|lab|lch|hwb|color)\([^)]+\)|#[0-9a-f]{3,8}|rgba?\([^)]+\)|hsla?\([^)]+\)|[a-z]+)/gi;
        const matches = (colorValue.match(colorRegex) || []).map(toLegacy);
        const cssColorFunctions = new Set(['oklab','oklch','lch','lab','color','display','hsl','rgb','rgba','hsla','hwb','srgb','inherit','initial','unset','none','auto','normal']);
        return matches.filter(c =>
          c !== 'transparent' && c !== 'rgba(0, 0, 0, 0)' && c !== 'rgba(0,0,0,0)' &&
          c.length > 2 && !cssColorFunctions.has(c.toLowerCase()) && !_modernColorRe.test(c)
        );
      }

      const paints: [string, string][] = [[bgColor, 'fill'], [textColor, 'text'], [borderColor, 'border']];
      const slot = slotOf(el);
      for (const [value, paint] of paints) {
        for (const color of extractColorsFromValue(value)) {
          if (colorAlpha(color) < 0.3) continue;
          const hex = normalizeColor(color);
          if (typeof hex !== 'string') continue;
          const key = hex + '|' + paint + '|' + slot;
          const row = occurrenceMap.get(key) || { hex, paints: paint, slot, count: 0, area: 0 };
          row.count++;
          if (paint === 'fill') row.area += rect.width * rect.height;
          occurrenceMap.set(key, row);
        }
      }
      if (isOpaque(bgColor) && isCrowdDot(el, rect, computed.backgroundColor)) {
        const dot = normalizeColor(bgColor);
        crowdDots.set(dot, (crowdDots.get(dot) ?? 0) + 1);
      }
      const allColors = paints.flatMap(([value]) => extractColorsFromValue(value));

      allColors.forEach((color) => {
        if (color && color !== "rgba(0, 0, 0, 0)" && color !== "transparent" && colorAlpha(color) >= 0.3) {
          const normalized = normalizeColor(color);
          const existing = colorMap.get(normalized) || { original: color, count: 0, bgCount: 0, bgArea: 0, score: 0, sources: new Set(), statusCount: 0, nonStatusCount: 0, isToken: tokenHexes.has(normalized) };
          // The opaque form represents the token; alpha variants of the same
          // normalized colour are usage, not identity.
          if (colorAlpha(color) > colorAlpha(existing.original)) existing.original = color;
          existing.count++;
          if (isStatus) existing.statusCount++; else existing.nonStatusCount++;
          if (extractColorsFromValue(bgColor).includes(color)) {
            existing.bgCount++;
            existing.bgArea += rect.width * rect.height;
          }
          existing.score += score;
          if (score > 1) {
            const source = context.split(" ")[0].substring(0, 30);
            if (source && !source.includes("__")) existing.sources.add(source);
          }
          colorMap.set(normalized, existing);
        }
      });

      if ((context.includes("primary") || el.matches('[class*="primary"]')) && !isRoleQualified(context)) {
        const candidate = bgColor !== "rgba(0, 0, 0, 0)" && bgColor !== "transparent" ? bgColor : textColor;
        if (colorAlpha(candidate) >= 0.7 && colorLightness(candidate) <= 0.95) { semanticColors.primary = candidate; primaryRule = 'class'; }
      }
      if (context.includes("secondary")) {
        const a = colorAlpha(bgColor);
        if (a >= 0.1) semanticColors.secondary = bgColor;
      }
    });

    // Canonical page surface + body text. Read the real computed values off the
    // document body rather than inferring from the palette: these are the actual
    // background the content sits on and the dominant body text colour, which is
    // exactly what a design system means by background/text tokens. The role
    // data already exists on palette entries; this promotes it to a named token.
    const surfaceEl = document.body || document.documentElement;
    if (surfaceEl) {
      let bgNode: Element | null = surfaceEl;
      for (let hop = 0; hop < 5 && bgNode; hop++) {
        const bg = toLegacy(getComputedStyle(bgNode).backgroundColor);
        if (bg && colorAlpha(bg) >= 0.9) { semanticColors.background = bg; break; }
        bgNode = bgNode.parentElement;
      }
      // Body and html often paint nothing, leaving the default white canvas the
      // user actually sees. Dark sites always set an explicit dark background, so
      // an unset chain means the rendered backdrop is white.
      if (!semanticColors.background) semanticColors.background = 'rgb(255, 255, 255)';
      const txt = toLegacy(getComputedStyle(surfaceEl).color);
      if (txt && colorAlpha(txt) >= 0.5) semanticColors.text = txt;
    }

    // Use most-common CTA background as primary if class-based detection missed it
    // Require at least 2 CTA occurrences to avoid single "Sign up" buttons dominating
    if (!semanticColors.primary && ctaPrimaryMap.size > 0) {
      let bestScore = -1;
      for (const [norm, entry] of ctaPrimaryMap) {
        if (entry.count < 2) continue;
        const data = colorMap.get(norm);
        if (data && data.score > bestScore) {
          bestScore = data.score;
          semanticColors.primary = entry.original;
          primaryRule = 'cta';
        }
      }
    }

    const threshold = Math.max(3, Math.floor(pageElements.length * 0.01));

    // Mirror of classifyStructural (lib/extractors/color-heuristics.ts). Saturation
    // is computed once and reused. The high-usage branch now only fires for
    // near-neutral colours: a saturated colour at high coverage is a deliberate
    // brand fill (coloured section/card), not chrome noise. NaN-safe throughout.
    function isStructuralColor(data, totalElements) {
      if (data.isToken) return false;
      if (data.original === "rgba(0, 0, 0, 0)" || data.original === "transparent") return true;
      const total = totalElements > 0 ? totalElements : 1;
      const usagePercent = (data.count / total) * 100;
      const normalized = normalizeColor(data.original);
      const hex = normalized.replace('#', '');
      const r = parseInt(hex.substring(0, 2), 16);
      const g = parseInt(hex.substring(2, 4), 16);
      const b = parseInt(hex.substring(4, 6), 16);
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const saturation = Number.isFinite(max) && max > 0 ? (max - min) / max : 0;
      // Near-neutral, high-usage, low-intent => layout fill / page background.
      if (usagePercent > 40 && data.score < data.count * 1.2 && saturation <= 0.2) return true;
      // Saturated, never a background, low-intent => incidental decoration.
      // Background colours (bgCount > 0) are exempt so card/section fills survive.
      if (data.bgCount === 0 && data.score < data.count * 1.5 && saturation > 0.3) return true;
      return false;
    }

    function deltaE(rgb1, rgb2) {
      function hexToRgb(hex) {
        if (!hex.startsWith("#")) return null;
        const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
        return result ? { r: parseInt(result[1], 16), g: parseInt(result[2], 16), b: parseInt(result[3], 16) } : null;
      }
      function rgbToXyz(r, g, b) {
        r = r / 255; g = g / 255; b = b / 255;
        r = r > 0.04045 ? Math.pow((r + 0.055) / 1.055, 2.4) : r / 12.92;
        g = g > 0.04045 ? Math.pow((g + 0.055) / 1.055, 2.4) : g / 12.92;
        b = b > 0.04045 ? Math.pow((b + 0.055) / 1.055, 2.4) : b / 12.92;
        return {
          x: (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) * 100,
          y: (r * 0.2126729 + g * 0.7151522 + b * 0.0721750) * 100,
          z: (r * 0.0193339 + g * 0.1191920 + b * 0.9503041) * 100,
        };
      }
      function xyzToLab(x, y, z) {
        // Exact CIE threshold constant, matching lib/colors.ts.
        x = x / 95.047; y = y / 100.000; z = z / 108.883;
        const f = (t) => t > 0.008856 ? Math.cbrt(t) : (903.3 * t + 16) / 116;
        const fx = f(x), fy = f(y), fz = f(z);
        return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
      }
      const rgb1Obj = hexToRgb(rgb1);
      const rgb2Obj = hexToRgb(rgb2);
      if (!rgb1Obj || !rgb2Obj) return 999;
      const xyz1 = rgbToXyz(rgb1Obj.r, rgb1Obj.g, rgb1Obj.b);
      const lab1 = xyzToLab(xyz1.x, xyz1.y, xyz1.z);
      const xyz2 = rgbToXyz(rgb2Obj.r, rgb2Obj.g, rgb2Obj.b);
      const lab2 = xyzToLab(xyz2.x, xyz2.y, xyz2.z);
      const dL = lab1.L - lab2.L, dA = lab1.a - lab2.a, dB = lab1.b - lab2.b;
      return Math.sqrt(dL * dL + dA * dA + dB * dB);
    }

    const rawColors = Array.from(colorMap.entries())
      .filter(([, data]) => data.count >= threshold)
      .map(([normalized, data]) => ({ color: data.original, normalized, count: data.count }));

    const palette = Array.from(colorMap.entries())
      .filter(([norm, data]) => {
        // Status/utility-only colours are not brand identity unless declared as
        // a token or recurring as a CTA background.
        const ctaEntry = ctaPrimaryMap.get(norm);
        const isCtaPrimary = ctaEntry && ctaEntry.count >= 2;
        if (!data.isToken && !isCtaPrimary && data.statusCount > 0 && data.nonStatusCount === 0) return false;
        // Declared brand tokens always qualify regardless of element count.
        const highScore = data.isToken || data.score >= 10 || (data.count > 0 && data.score / data.count >= 3);
        if (!highScore && data.count < threshold) return false;
        if (isStructuralColor(data, totalElements)) return false;
        return true;
      })
      .map(([normalizedColor, data]) => ({
        color: data.original,
        normalized: normalizedColor,
        count: data.count,
        confidence: data.isToken
          ? (data.score > 5 ? "high" : "medium")
          : data.score > 20 ? "high" : data.score > 5 ? "medium" : "low",
        sources: Array.from(data.sources).slice(0, 3),
        ...(tokenNames.has(normalizedColor) ? { tokens: tokenNames.get(normalizedColor) } : {}),
      }))
      .sort((a, b) => b.count - a.count);

    const perceptuallyDeduped = [];
    const merged = new Set();
    palette.forEach((color, index) => {
      if (merged.has(index)) return;
      const similar = [color];
      for (let i = index + 1; i < palette.length; i++) {
        if (merged.has(i)) continue;
        if (deltaE(color.normalized, palette[i].normalized) < 15) {
          similar.push(palette[i]);
          merged.add(i);
        }
      }
      // Prefer a declared brand token as the canonical representative of a merged
      // cluster, then highest usage. Keeps the author's exact brand hex rather
      // than an incidental computed value 1-2 levels off (quantization drift).
      const representative = similar.sort((a, b) =>
        ((tokenHexes.has(b.normalized) ? 1 : 0) - (tokenHexes.has(a.normalized) ? 1 : 0))
        || (b.count - a.count))[0];
      const tokens = similar.flatMap((c) => c.tokens ?? []);
      perceptuallyDeduped.push(tokens.length ? { ...representative, tokens } : representative);
    });

    // Fallback: pick most chromatic non-gray palette color as primary
    if (!semanticColors.primary && perceptuallyDeduped.length > 0) {
      const best = perceptuallyDeduped
        .filter(c => c.confidence !== 'low' && !(c.count < 10 && forData(c.normalized)))
        .map(c => ({ c, chroma: chroma(c.normalized), isToken: tokenHexes.has(c.normalized) }))
        .filter(({ chroma }) => chroma > 0.15)
        // Brand-token provenance is a bonus on top of prominence, not an
        // override: a declared token beats incidental colours, but a dominant
        // high-usage colour still wins over a barely-used token.
        .sort((a, b) =>
          ((weight(b.c) + (b.isToken ? 20 : 0)) - (weight(a.c) + (a.isToken ? 20 : 0)))
          || (b.chroma - a.chroma))[0];
      if (best) { semanticColors.primary = best.c.color; primaryRule = best.isToken ? 'token' : 'chromatic'; }
    }
    // A monochrome site: the shared button fill is the primary.
    if (!semanticColors.primary && ctaNeutralMap.size > 0) {
      const top = [...ctaNeutralMap.values()].sort((a, b) => b.count - a.count)[0];
      if (top.count >= 2) { semanticColors.primary = top.original; primaryRule = 'monochrome-cta'; }
    }

    // Near-neutral primaries are the dominant mis-pick: a dark text/background
    // colour out-scores the real brand hue. If the chosen primary is near-neutral
    // but a strong chromatic candidate exists (a declared brand token or a
    // recurring CTA background), prefer the chromatic one. Genuinely monochrome
    // brands have no such candidate, so they are left untouched.
    if (semanticColors.primary) {
      const primaryNorm = normalizeColor(semanticColors.primary);
      if (typeof primaryNorm === 'string' && chroma(primaryNorm) < 0.20) {
        // Only the strongest brand signals override a near-neutral primary: a
        // declared brand token or a recurring CTA background. A merely
        // high-confidence chromatic accent is not enough; that would demote a
        // deliberately neutral brand identity for an incidental accent.
        const chromatic = perceptuallyDeduped
          .map((c) => ({ c, ch: chroma(c.normalized), isToken: tokenHexes.has(c.normalized) && !forData(c.normalized), isCta: ctaPrimaryMap.has(c.normalized) }))
          .filter((x) => x.ch > 0.25 && (x.isToken || x.isCta))
          .sort((a, b) =>
            ((weight(b.c) + (b.isToken ? 20 : 0) + (b.isCta ? 20 : 0)) - (weight(a.c) + (a.isToken ? 20 : 0) + (a.isCta ? 20 : 0)))
            || (b.ch - a.ch))[0];
        if (chromatic) { semanticColors.primary = chromatic.c.color; primaryRule = chromatic.isToken ? 'neutral-rescue-token' : 'neutral-rescue-cta'; }
      }
    }

    // A pale grey fill on a light page is the quiet button, not the main one.
    const black = ctaNeutralMap.get('#000000');
    const lightPage = /^#[d-f].[d-f].[d-f].$/.test(normalizeColor(semanticColors.background) ?? '');
    if (lightPage && primaryRule === 'cta' && black?.count >= 2 && /^#[ef].[ef].[ef].$/.test(normalizeColor(semanticColors.primary) ?? '') && chroma(normalizeColor(semanticColors.primary)) < 0.05) {
      semanticColors.primary = black.original;
      primaryRule = 'monochrome-cta';
    }

    const PRIMARY_REASONS: Record<string, string> = {
      'class': 'an element class names it primary',
      'cta': 'recurring call-to-action background',
      'token': 'most used chromatic colour, declared as a custom property',
      'chromatic': 'most used chromatic palette colour',
      'monochrome-cta': 'shared button fill on a monochrome page',
      'neutral-rescue-token': 'near-neutral pick replaced by a declared chromatic token',
      'neutral-rescue-cta': 'near-neutral pick replaced by a recurring chromatic CTA',
    };
    const primaryNormalized = semanticColors.primary ? normalizeColor(semanticColors.primary) : null;
    const primaryCandidates = perceptuallyDeduped
      .filter(c => chroma(c.normalized) > 0.15 && c.normalized !== primaryNormalized)
      .slice(0, 5)
      .map(c => ({ color: c.normalized, count: c.count, sources: (c.sources || []).slice(0, 3) }));
    const semanticEvidence = {
      primary: semanticColors.primary
        ? { decision: 'elected', rule: primaryRule, reason: PRIMARY_REASONS[primaryRule] || primaryRule,
            tokens: tokenNames.get(primaryNormalized) || [], alternates: primaryCandidates }
        : { decision: 'refused', rule: null,
            reason: primaryCandidates.length === 0
              ? 'no chromatic colour reached the palette'
              : `${primaryCandidates.length} chromatic colours in the palette, all at low confidence`,
            tokens: [], alternates: primaryCandidates },
    };

    // Accent vs primary. A brand often runs a primary alongside a distinct, more
    // saturated accent (e.g. a cyan brand mark beside a navy primary). Surface
    // the accent as its own token so the two are not collapsed: the most
    // chromatic high-/medium-confidence palette colour whose hue is clearly
    // different from primary. Additive only — never alters the primary pick,
    // which already resolves most brands correctly.
    if (semanticColors.primary) {
      const primaryNorm = normalizeColor(semanticColors.primary);
      const primaryHue = typeof primaryNorm === 'string' ? hueOf(primaryNorm) : -1;
      const accent = perceptuallyDeduped
        .filter(c => c.confidence !== 'low')
        .map(c => ({ c, ch: chroma(c.normalized), hue: hueOf(c.normalized) }))
        .filter(x => x.ch > 0.25 && x.c.normalized !== primaryNorm &&
          (primaryHue < 0 || hueDistance(x.hue, primaryHue) > 30))
        .sort((a, b) => b.ch - a.ch)[0];
      if (accent) semanticColors.accent = accent.c.color;
    }

    // Full detected set — every colour that passed the alpha>=0.3 gate, with NO
    // frequency threshold and NO perceptual merge, so near-identical shades survive
    // as the design signal they are (six reds stay six reds). This is the high-recall
    // candidate set the ML pipeline consumes; the curated `palette` above remains the
    // product default. `usageFrac` counts elements; `areaFrac` is the share of
    // painted background area, so a hero fill is not outranked by small icons.
    // Nested fills each count their own box, so this is a ranking proxy and not
    // a fraction of the screen.
    const detectedTotal = Array.from(colorMap.values()).reduce((s, d) => s + (d.count || 0), 0) || 1;
    const detectedArea = Array.from(colorMap.values()).reduce((s, d) => s + (d.bgArea || 0), 0);
    const detected = Array.from(colorMap.entries())
      .filter(([norm]) => typeof norm === 'string' && /^#[0-9a-f]{6}$/i.test(norm))
      .map(([normalized, data]) => ({
        color: data.original,
        normalized,
        count: data.count,
        usageFrac: data.count / detectedTotal,
        areaFrac: detectedArea > 0 ? data.bgArea / detectedArea : 0,
        confidence: data.isToken
          ? (data.score > 5 ? 'high' : 'medium')
          : data.score > 20 ? 'high' : data.score > 5 ? 'medium' : 'low',
        sources: Array.from(data.sources).slice(0, 5),
        isToken: !!data.isToken,
      }))
      .sort((a, b) => b.count - a.count);

    const occurrences = Array.from(occurrenceMap.values())
      .filter((o) => /^#[0-9a-f]{6}$/i.test(o.hex))
      .map((o) => ({ hex: o.hex, paints: o.paints, slot: o.slot, count: o.count, area: Math.round(o.area), cssVar: tokenNames.get(o.hex)?.[0] ?? null, state: null }))
      .sort((a, b) => b.count - a.count || a.hex.localeCompare(b.hex) || a.paints.localeCompare(b.paints) || a.slot.localeCompare(b.slot));

    return { semantic: semanticColors, semanticEvidence, palette: perceptuallyDeduped, cssVariables, detected, occurrences, _raw: rawColors, hasParts: parts.length > 0 };
  }, withParts);
}

/** The page alone decides the roles. Its components add the colours it lacks, and give the primary only when it has none. */
export async function extractColors(page) {
  const { hasParts, ...result } = await readColors(page, false);
  if (hasParts) {
    const { semantic, semanticEvidence, palette, detected, occurrences } = await readColors(page, true);
    if (!result.semantic.primary && semantic.primary) Object.assign(result, { semantic, semanticEvidence });
    const added = palette.filter((entry) => !result.palette.some((known) => deltaE(known.normalized, entry.normalized) < 15));
    result.palette.push(...added.map(({ tokens: _tokens, ...entry }) => ({ ...entry, sources: ['web component'] })));
    Object.assign(result, { detected, occurrences });
  }

  if (result && result.palette) {
    result.palette = result.palette.map((colorItem) => {
      const converted = convertColor(colorItem.normalized || colorItem.color);
      if (converted) return { ...colorItem, lch: converted.lch, oklch: converted.oklch };
      return colorItem;
    });

    result.palette = result.palette.map((colorItem) => {
      const hex = colorItem.normalized || colorItem.color;
      const confidence = capConfidenceByUsage(colorItem.confidence, colorItem.count);
      const role = colorRole(hex, { ...colorItem, confidence });
      const onColor = bestOnColor(hex);
      const hover = hoverVariant(hex);
      return {
        ...colorItem,
        confidence,
        role,
        onColor,
        hover,
      };
    });
    result.palette = markVariants(result.palette, result.semantic?.primary ? toOpaque(result.semantic.primary) : null);
  }

  if (result && result.cssVariables) {
    const enhancedCssVariables: Record<string, CssVariable> = {};
    const declared = result.cssVariables as Record<string, { value: string; scope: 'root' | 'body' }>;
    for (const [name, { value, scope }] of Object.entries(declared)) {
      const converted = convertColor(value);
      // value stays the author's declared token verbatim (provenance);
      // hex gives consumers a parseable identity for modern notations.
      enhancedCssVariables[name] = converted
        ? { value, hex: converted.hex, lch: converted.lch, oklch: converted.oklch, scope }
        : { value, scope };
    }
    result.cssVariables = enhancedCssVariables;
  }

  return result;
}

/**
 * Confidence is a claim about brand identity, and semantic context alone cannot
 * carry it. The palette scored context only, so a single hero element — or a
 * declared token the page never actually paints — came out "high" off one
 * occurrence. Spacing and radii have gated on usage from the start; this gives
 * colour the same floor. A colour seen once is medium at best, whatever its
 * score says, and two occurrences are the least that can support "high".
 *
 * Pure and exported so the floor is unit-testable without a browser.
 */
const MIN_COUNT_FOR_HIGH = 3;
const MIN_COUNT_FOR_MEDIUM = 2;

export function capConfidenceByUsage(confidence, count) {
  const seen = typeof count === 'number' ? count : 0;
  if (confidence === 'high' && seen < MIN_COUNT_FOR_HIGH) {
    return seen >= MIN_COUNT_FOR_MEDIUM ? 'medium' : 'low';
  }
  if (confidence === 'medium' && seen < MIN_COUNT_FOR_MEDIUM) return 'low';
  return confidence;
}

function hexToRgb(hex) {
  const m = /^#([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!m) return null;
  return { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) };
}

function bestOnColor(hex) {
  const onWhite = contrastRatio(hex, '#ffffff') ?? 1;
  const onBlack = contrastRatio(hex, '#000000') ?? 1;
  return onWhite >= onBlack ? '#ffffff' : '#000000';
}

function colorRole(hex, colorItem) {
  const rgb = hexToRgb(hex);
  if (!rgb) return 'unknown';
  const lum = relativeLuminance(hex);
  // Surface: near-pure white or black only
  if (lum > 0.9 || lum < 0.005) return 'surface';
  // Neutral: low HSL saturation (grays, off-whites, taupes)
  const max = Math.max(rgb.r, rgb.g, rgb.b) / 255;
  const min = Math.min(rgb.r, rgb.g, rgb.b) / 255;
  const saturation = max === 0 ? 0 : (max - min) / max;
  if (saturation < 0.12) return 'neutral';
  // Accent: anything chromatic with meaningful confidence
  if (colorItem.confidence === 'high' || colorItem.confidence === 'medium') return 'accent';
  return 'supporting';
}

function hoverVariant(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const lum = relativeLuminance(hex);
  // Lighten dark colors, darken light ones — always move toward better contrast
  const factor = lum < 0.18 ? 1.2 : 0.85;
  const clamp = v => Math.min(255, Math.max(0, Math.round(v)));
  const r = clamp(rgb.r * factor);
  const g = clamp(rgb.g * factor);
  const b = clamp(rgb.b * factor);
  return `#${r.toString(16).padStart(2,'0')}${g.toString(16).padStart(2,'0')}${b.toString(16).padStart(2,'0')}`;
}

function toOpaque(color) {
  if (!color) return null;
  if (color.startsWith('#')) return color;
  const m = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (!m) return null;
  return `#${(+m[1]).toString(16).padStart(2,'0')}${(+m[2]).toString(16).padStart(2,'0')}${(+m[3]).toString(16).padStart(2,'0')}`;
}

/** Marks alpha and lightness variants of the primary: rgba(99,91,255,0.1) is a variant of #635bff, not another brand colour. */
export function markVariants<T extends { normalized?: string; color: string; role?: string }>(palette: T[], primary: string | null): (T & { variantOf?: string })[] {
  const anchor = primary ? hexToRgb(primary) : null;
  return palette.map((entry) => {
    const { variantOf: _old, ...rest } = entry as T & { variantOf?: string };
    const rgb = anchor && entry.role !== 'surface' ? hexToRgb(entry.normalized || entry.color) : null;
    return (rgb && isSameHueFamily(rgb, anchor) ? { ...rest, variantOf: 'primary' } : rest) as T & { variantOf?: string };
  });
}

function isSameHueFamily(rgb, primaryRgb, threshold = 30) {
  // Compare hue in HSL space — same hue ±threshold degrees = variant
  function toHsl({ r, g, b }) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l };
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
      case g: h = ((b - r) / d + 2) / 6; break;
      default: h = ((r - g) / d + 4) / 6;
    }
    return { h: h * 360, s, l };
  }
  const h1 = toHsl(rgb);
  const h2 = toHsl(primaryRgb);
  // Low saturation colors are not hue-family variants
  if (h1.s < 0.1 || h2.s < 0.1) return false;
  const diff = Math.abs(h1.h - h2.h);
  return Math.min(diff, 360 - diff) < threshold;
}

export async function extractWcagPairs(page, onSkipped: (texts: number) => void = () => {}) {
  let rawPairs = [];
  try {
    const read = await page.evaluate((painted) => {
      const paintedImage = new Function(`${painted}; return paintedImage;`)();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext('2d');

      function parseRgba(color) {
        if (!color) return null;
        try {
          const m = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
          if (m) {
            const a = m[4] !== undefined ? parseFloat(m[4]) : 1;
            return { r: parseInt(m[1]), g: parseInt(m[2]), b: parseInt(m[3]), a };
          }
          if (/^#[0-9a-f]{6}$/i.test(color)) {
            return { r: parseInt(color.slice(1, 3), 16), g: parseInt(color.slice(3, 5), 16), b: parseInt(color.slice(5, 7), 16), a: 1 };
          }
          if (!ctx) return null;
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = 'rgba(0,0,0,0)';
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
          return { r, g, b, a: a / 255 };
        } catch {
          return null;
        }
      }

      function toHexFromRgb(r, g, b) {
        const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
        return `#${c(r)}${c(g)}${c(b)}`;
      }

      const blend = (over, under) => ({ r: over.r * over.a + under.r * (1 - over.a), g: over.g * over.a + under.g * (1 - over.a), b: over.b * over.a + under.b * (1 - over.a), a: 1 });
      const light = ({ r, g, b }) => [r, g, b].reduce((sum, v, i) => sum + [0.2126, 0.7152, 0.0722][i] * (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4), 0);
      const against = (x, y) => (Math.max(light(x), light(y)) + 0.05) / (Math.min(light(x), light(y)) + 0.05);

      // The darkest and the lightest color behind the element: one color on a flat surface, white when nothing is painted,
      // null on a picture or a gradient too wide to grade.
      const known = new Map();
      function backgroundsOf(node) {
        if (!node || node.tagName === 'HTML') return [{ r: 255, g: 255, b: 255, a: 1 }];
        if (!known.has(node)) known.set(node, readBackgrounds(node));
        return known.get(node);
      }
      function readBackgrounds(node) {
        const fill = parseRgba(getComputedStyle(node).backgroundColor);
        const over = paintedImage(node);
        if (over && !over.stops) return over.tiled && fill?.a >= 0.999 ? [fill] : null;
        const below = fill?.a >= 0.999 ? [fill] : backgroundsOf(node.parentElement)?.map((under) => fill?.a > 0.001 ? blend(fill, under) : under);
        if (!over || !below) return below ?? null;
        const mixed = below.flatMap((under) => over.stops.map(parseRgba).filter(Boolean).map((stop) => blend(stop, under)));
        if (!mixed.length) return below;
        if (['r', 'g', 'b'].some((k) => Math.max(...mixed.map((c) => c[k])) - Math.min(...mixed.map((c) => c[k])) > 96)) return null;
        mixed.sort((x, y) => light(x) - light(y));
        return [mixed[0], mixed[mixed.length - 1]];
      }

      // "logo" as a whole word: [class*=logo] alone also matches "logout".
      const LOGO_NAME = /(^|[^a-z])(logo|wordmark)([^a-z]|$)/i;
      const LOGO_SEL = '[class*="logo" i], [id*="logo" i], [class*="wordmark" i]';
      function isExempt(el) {
        if (el.closest('[aria-hidden="true"], [disabled], [aria-disabled="true"], fieldset[disabled]')) return true;
        const hit = el.closest(LOGO_SEL);
        if (!hit || !LOGO_NAME.test(hit.className + ' ' + hit.id)) return false;
        // 1.4.3 exempts the logotype, not a container named after it: a
        // ".logo-bar" header holding nav links is not a logotype.
        return hit.textContent.trim() === el.textContent.trim();
      }

      function hasOwnText(el) {
        for (const node of el.childNodes) {
          if (node.nodeType === 3 && node.nodeValue.trim()) return true;
        }
        return false;
      }

      const seen = new Map();
      let checked = 0;
      let skipped = 0;
      for (const el of document.querySelectorAll('body *:not(script, style, noscript, template, option, canvas, video, audio, iframe, object, svg *)')) {
        if (!hasOwnText(el)) continue;
        if (checked++ > 1500) break;
        try {
          const s = getComputedStyle(el);
          if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') continue;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0 || rect.right <= 0 || rect.bottom + scrollY <= 0) continue;
          if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
          if (isExempt(el)) continue;
          const fgRgba = parseRgba(s.color);
          if (!fgRgba || fgRgba.a < 0.1) continue;
          const behind = backgroundsOf(el);
          if (!behind) { skipped++; continue; }
          const [worst] = behind.map((under) => ({ under, text: blend(fgRgba, under) })).sort((x, y) => against(x.text, x.under) - against(y.text, y.under));
          const bgRgb = worst.under;
          const fg = toHexFromRgb(worst.text.r, worst.text.g, worst.text.b);
          const bg = toHexFromRgb(bgRgb.r, bgRgb.g, bgRgb.b);
          if (fg === bg) continue;
          const parsedSize = parseFloat(s.fontSize);
          const fontSize = Number.isFinite(parsedSize) && parsedSize > 0 ? parsedSize : 16;
          const weight = parseInt(s.fontWeight, 10) || 400;
          const key = fg + '/' + bg + '|' + fontSize + '|' + weight;
          const entry = seen.get(key);
          if (!entry) {
            seen.set(key, { fg, bg, count: 1, fontSize, fontWeight: weight });
          } else {
            entry.count++;
          }
        } catch { /* skip any element that throws */ }
      }

      return { found: Array.from(seen.values()).sort((a, b) => b.count - a.count).slice(0, 200), skipped };
    }, PAINTED);
    rawPairs = read.found;
    onSkipped(Number(read.skipped) || 0);
  } catch {
    return [];
  }

  const { gradeContrast, isLargeScale } = await import('../colors.js');

  const byPair = new Map();
  for (const { fg, bg, count, fontSize, fontWeight } of rawPairs) {
    const large = fontSize === undefined ? undefined : isLargeScale(fontSize, fontWeight ?? 400);
    const key = [fg, bg].sort().join('/') + (large === undefined ? '' : large ? '/lg' : '/sm');
    const entry = byPair.get(key);
    if (!entry) {
      byPair.set(key, { fg, bg, count, fontSize, fontWeight, large, ways: { [fg]: count } });
    } else {
      entry.count += count;
      entry.ways[fg] = (entry.ways[fg] ?? 0) + count;
      if (entry.ways[fg] > entry.ways[entry.fg]) Object.assign(entry, { fg, bg });
      // Report the smallest occurrence: it is the one closest to failing.
      if (fontSize != null && (entry.fontSize == null || fontSize < entry.fontSize)) {
        entry.fontSize = fontSize;
        entry.fontWeight = fontWeight;
      }
    }
  }

  const pairs = [];
  for (const { fg, bg, count, fontSize, fontWeight, large } of byPair.values()) {
    try {
      const graded = gradeContrast(fg, bg, large);
      if (!graded) continue;
      const { ratio, ...grades } = graded;
      pairs.push({
        fg, bg, ratio, count,
        ...grades,
        fontSize: fontSize === undefined ? undefined : Math.round(fontSize * 10) / 10,
        fontWeight,
      });
    } catch { /* skip malformed pair */ }
  }

  return pairs.sort((a, b) => b.count - a.count).slice(0, 50);
}

/**
 * Bind each observed WCAG contrast pair back onto the palette candidate it was
 * measured against, so a colour carries "this is AA-compliant text against X"
 * as a feature. Mutates each matching entry's `contrastAgainst` in place and
 * returns the palette for convenience; entries with no observed pair are
 * left untouched (no empty array).
 */
export function bindContrastToPalette(palette: unknown, wcagPairs: unknown): unknown {
  if (!Array.isArray(palette) || !Array.isArray(wcagPairs) || !wcagPairs.length) return palette;
  const byColor = new Map<string, { bg: string; ratio: number; aa: boolean }[]>();
  const add = (self: string, other: string, ratio: number, aa: boolean) => {
    if (!self || !other) return;
    if (!byColor.has(self)) byColor.set(self, []);
    byColor.get(self).push({ bg: other, ratio, aa });
  };
  for (const p of wcagPairs) {
    if (!p || !p.fg || !p.bg) continue;
    add(p.fg, p.bg, p.ratio, p.aa);
    add(p.bg, p.fg, p.ratio, p.aa);
  }
  for (const entry of palette) {
    if (!entry || !entry.normalized) continue;
    const matches = byColor.get(entry.normalized);
    if (!matches || !matches.length) continue;
    const byOther = new Map();
    for (const m of matches) {
      const prev = byOther.get(m.bg);
      if (!prev || m.ratio > prev.ratio) byOther.set(m.bg, m);
    }
    entry.contrastAgainst = Array.from(byOther.values()).sort((a, b) => b.ratio - a.ratio).slice(0, 10);
  }
  return palette;
}

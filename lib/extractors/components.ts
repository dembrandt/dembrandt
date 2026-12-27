import type { JSHandle, Page } from 'playwright-core';
import { CONTROL_BOX_SOURCE } from './control-box.js';
import { LABEL } from './label.js';
import { NOT_MAIN } from './primary.js';

const found = new WeakMap<object, { groups: JSHandle<Element[][]>; index: number }>();

/** The page elements behind an extracted entry, or null for one that did not come from this page. */
export async function elementsOf(entry: object): Promise<JSHandle<Element[]> | null> {
  const at = found.get(entry);
  return at ? at.groups.evaluateHandle((groups, index) => groups[index], at.index) : null;
}

export async function remember<T>(result: JSHandle<{ data: T; els: Element[][] }>, entries: (data: T) => object[], clean: (data: T) => T = (data) => data): Promise<T> {
  const data = clean(await result.evaluate((r) => r.data) as T);
  const groups = await result.evaluateHandle((r) => r.els);
  entries(data).forEach((entry, index) => found.set(entry, { groups, index }));
  return data;
}

export async function extractButtonStyles(page: Page): Promise<any[]> {
  return remember(await page.evaluateHandle(({ controlBoxSource, labelSource, notMain }) => {
    const aside = new RegExp(notMain, 'i');
    const controlBox = new Function(controlBoxSource + '\nreturn controlBox;')();
    const { deepest, familyName } = new Function(labelSource + '\nreturn { deepest, familyName };')();
    // Only real interactive buttons — not tabs, menus, dropdowns
    const isShadow = (root: Node | null): root is ShadowRoot => root?.nodeType === 11;
    const inTree = (root: Document | ShadowRoot): Element[] => {
      const all = [...root.querySelectorAll('button, a[href], [role="button"]')];
      for (const el of root.querySelectorAll('*')) try { if (isShadow(el.shadowRoot)) all.push(...inTree(el.shadowRoot)); } catch { /* an element can redefine shadowRoot */ }
      return all;
    };
    // Pattern libraries show their buttons in frames with an address on the site. Ads and chats write into a frame without one.
    const frames = [...document.querySelectorAll('iframe[src]')].flatMap((frame: HTMLIFrameElement) => {
      try {
        const src = frame.getAttribute('src')!.trim();
        const address = new URL(src, location.href);
        const own = src && address.origin === location.origin && !/consent|cookie|captcha|chat/i.test(`${address.pathname} ${frame.id} ${frame.className} ${frame.title} ${frame.name}`);
        // A frame that a script writes into has the address of the page.
        return own && frame.contentDocument && frame.contentDocument.URL.split('#')[0] !== document.URL.split('#')[0] && frame.getBoundingClientRect().height > 0 && frame.checkVisibility() ? [frame.contentDocument] : [];
      } catch { return []; }
    }).slice(0, 12);
    const candidates = [document, ...frames].flatMap((root) => { try { return inTree(root); } catch { return []; } });
    /** The element that holds the shadow tree or the frame this one is in. */
    const holder = (el: Element): Element | null => {
      const root = el.getRootNode();
      return root === document ? null : isShadow(root) ? root.host : (root as Document).defaultView?.frameElement ?? null;
    };
    const within = (el: Element | null, selector: string): boolean => !!el && (!!el.closest(selector) || within(holder(el), selector));
    /** A chat button, a notice or a hidden frame: something laid over the page and not a part of it. */
    const overlaid = (el: Element): boolean => {
      if (within(el, 'dialog, [role="dialog"], [role="alertdialog"]')) return true;
      for (let n: Element | null = el; n; n = n.parentElement ?? holder(n)) {
        const s = getComputedStyle(n);
        const box = n.getBoundingClientRect();
        if (s.opacity === '0' || s.position === 'fixed' && box.bottom > innerHeight / 2 && (box.height < innerHeight * 0.9 || !n.querySelector('nav, main') && /cookie|consent/i.test((n.textContent ?? '').slice(0, 3000)))) return true;
      }
      return false;
    };

    const splitTopLevel = (value, sep) => {
      const parts = [];
      let depth = 0, quote = '', start = 0;
      for (let i = 0; i < value.length; i++) {
        const ch = value[i];
        if (quote) {
          if (ch === '\\') { i++; continue; }
          if (ch === quote) quote = '';
          continue;
        }
        if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '(') depth++;
        else if (ch === ')') depth = Math.max(0, depth - 1);
        else if (depth === 0 && (sep === ' ' ? /\s/.test(ch) : ch === sep)) { parts.push(value.slice(start, i)); start = i + 1; }
      }
      parts.push(value.slice(start));
      return parts.map((p) => p.trim()).filter(Boolean);
    };

    const isTransparent = (color) =>
      !color || color === 'transparent' || color === 'rgba(0, 0, 0, 0)';

    // A badge or a key hint inside the button is a word of its own, and a label repeated for narrow screens is hidden.
    const visibleText = (el) => {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let text = '';
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        let box = node.parentElement;
        while (box !== el && box?.parentElement && getComputedStyle(box).display === 'contents') box = box.parentElement;
        if (!box?.checkVisibility()) continue;
        const letter = /^\p{L}$/u.test(node.textContent.trim());
        const apart = !letter && box !== el && getComputedStyle(box).display !== 'inline';
        text += apart ? ` ${node.textContent} ` : node.textContent;
      }
      if (!text.trim()) text = [...el.querySelectorAll('slot')].flatMap((slot) => slot.assignedNodes({ flatten: true }).map((node) => (node.nodeType === 3 ? node.textContent : (node as HTMLElement).innerText) ?? '')).join(' ');
      return text.trim().replace(/\s+/g, ' ');
    };

    const results = [];

    for (const el of candidates) {
      try {
        const computed = getComputedStyle(el);
        const rect = el.getBoundingClientRect();

        if (rect.width === 0 || rect.height === 0) continue;
        if (computed.display === 'none' || computed.visibility === 'hidden') continue;

        // Skip nav/menu context elements
        const role = el.getAttribute('role');
        if (['tab', 'menuitem', 'option', 'switch', 'treeitem'].includes(role)) continue;
        if (within(el, '[role="tablist"], [role="menu"], [role="menubar"], nav, footer')) continue;
        if (holder(el) && overlaid(el)) continue;
        const framed = el.ownerDocument !== document;
        const isLink = el.tagName === 'A';
        if (isLink && (el.matches('[aria-current]:not([aria-current="false"])') || within(el, 'aside'))) continue;

        // Must have a visible background or border — not just inherited
        const bg = computed.backgroundColor;
        const borderWidth = Math.max(...[computed.borderTopWidth, computed.borderRightWidth, computed.borderBottomWidth, computed.borderLeftWidth].map((w) => parseFloat(w) || 0));
        const layers = splitTopLevel(computed.backgroundImage, ',');
        const sizes = splitTopLevel(computed.backgroundSize, ',').map((l) => splitTopLevel(l, ' '));
        const positions = splitTopLevel(computed.backgroundPosition, ',').map((l) => splitTopLevel(l, ' '));
        const repeats = splitTopLevel(computed.backgroundRepeat, ',').map((l) => splitTopLevel(l, ' '));
        const clips = splitTopLevel(computed.backgroundClip || (computed as any).webkitBackgroundClip || 'border-box', ',');
        const KEYWORD = { left: '0%', top: '0%', center: '50%', right: '100%', bottom: '100%' };
        const sizeOf = (token, full) => (token === 'auto' ? full : token.endsWith('%') ? full * parseFloat(token) / 100 : parseFloat(token));
        const coversAxis = (sizeToken, posToken, repeats, full) => {
          if (repeats) return true;
          const size = sizeOf(sizeToken ?? 'auto', full);
          const pos = KEYWORD[posToken] ?? posToken ?? '0%';
          const start = pos.endsWith('%') ? (full - size) * parseFloat(pos) / 100 : parseFloat(pos);
          return Math.min(start + size, full) - Math.max(start, 0) >= full / 2;
        };
        const fillsBox = (i) => {
          if (/text/.test(clips[i % clips.length] ?? '')) return false;
          const size = sizes[i % sizes.length] ?? ['auto'];
          if (size.length === 1 && /^(cover|contain)$/.test(size[0])) return true;
          const pos = positions[i % positions.length] ?? ['0%', '0%'];
          const rep = repeats[i % repeats.length] ?? ['repeat'];
          const [rx, ry] = rep.length === 2 ? rep.map((r) => r !== 'no-repeat') : [/^(repeat|repeat-x|space|round)$/.test(rep[0]), /^(repeat|repeat-y|space|round)$/.test(rep[0])];
          return coversAxis(size[0], pos[0], rx, rect.width) && coversAxis(size[1] ?? 'auto', pos[1], ry, rect.height);
        };
        const stopAlpha = (c) => {
          const parts = c.slice(c.indexOf('(') + 1, -1).split(/[\s,/]+/).filter(Boolean);
          const commaRgba = /^rgba\(/.test(c) && parts.length === 4;
          const slash = c.includes('/') ? parts[parts.length - 1] : null;
          const a = commaRgba ? parts[3] : slash;
          return a == null ? 1 : a.endsWith('%') ? parseFloat(a) / 100 : parseFloat(a);
        };
        const hasVisibleStop = (layer) => (layer.match(/(?:rgba?|hsla?|oklch|oklab|lch|lab|color)\([^()]*\)/g) ?? []).some((c) => stopAlpha(c) > 0.1);
        const gradientShows = layers.some((l, i) => /gradient\(/.test(l) && hasVisibleStop(l) && fillsBox(i));
        const gradient = gradientShows ? computed.backgroundImage : undefined;
        const hasBackground = !isTransparent(bg) || Boolean(gradient);
        const hasBorder = borderWidth > 0 && !isTransparent(computed.borderColor);

        if (!hasBackground && !hasBorder) continue;

        // Size sanity: real buttons aren't huge or tiny
        if (rect.height < 24 || rect.height > 100) continue;
        if (rect.width < 40 || rect.width > 600) continue;

        // Prefer above-the-fold
        const aboveFold = !framed && rect.top < window.innerHeight;

        // Score by prominence
        let score = 0;
        if (el.tagName === 'BUTTON' || isLink && hasBackground && rect.height >= 34 && rect.height <= 64) score += 30;
        if (role === 'button') score += 20;
        if (hasBackground) score += 20;
        if (hasBorder && !hasBackground) score += 10;
        if (aboveFold) score += 15;
        if (!framed && rect.top < 300) score += 10;

        // Skip buttons with no visible text
        const text = visibleText(el);
        if (text.length === 0) continue;

        // Skip fully transparent backgrounds with no border (ghost-only inherited bg)
        if (!hasBackground && !hasBorder) continue;

        const label = getComputedStyle(deepest(el));
        results.push({
          el,
          framed,
          score,
          aboveFold: !framed && rect.top + scrollY < innerHeight && rect.bottom + scrollY > 0 && rect.right + scrollX > 0 && rect.left + scrollX < innerWidth,
          own: `${computed.color}|${computed.fontSize}`,
          state: {
            backgroundColor: bg,
            backgroundImage: gradient,
            color: isTransparent(label.color) ? computed.color : label.color,
            padding: computed.padding,
            borderRadius: computed.borderRadius,
            border: `${computed.borderWidth} ${computed.borderStyle} ${computed.borderColor}`,
            boxShadow: computed.boxShadow !== 'none' ? computed.boxShadow : undefined,
            fontFamily: familyName(label.fontFamily.split(',')[0].replace(/["']/g, '').trim()),
            fontSize: label.fontSize,
            fontWeight: label.fontWeight,
          },
          box: controlBox(computed, rect.height),
          text: text.slice(0, 40),
        });
      } catch {}
    }

    // Sort by score, deduplicate by visual fingerprint
    results.sort((a, b) => Number(a.framed) - Number(b.framed) || b.score - a.score);

    const seen = new Map();
    const unique = [];
    const els = [];
    for (const r of results) {
      const s = r.state;
      const key = `${s.backgroundColor}|${s.backgroundImage}|${r.own}|${s.borderRadius}|${s.border}|${s.padding}`;
      if (seen.has(key)) els[seen.get(key)]?.push(r.el);
      else if (unique.length < 16) {
        seen.set(key, unique.length);
        els.push([r.el]);
        unique.push({
          states: { default: s },
          fontWeight: s.fontWeight,
          fontSize: s.fontSize,
          box: r.box,
          text: r.text,
          confidence: r.score >= 40 ? 'high' : 'medium',
          ...(r.framed && { source: 'frame' }),
        });
      }
      const kept = unique[seen.get(key)];
      if (kept && r.aboveFold && !aside.test(r.text)) kept.aboveFold = true;
      if (kept && aside.test(kept.text) && !aside.test(r.text)) kept.text = r.text;
    }
    unique.forEach((entry, i) => { if (els[i].every((el) => el.matches(':disabled, [aria-disabled="true"]'))) entry.disabled = true; });

    // The pointer works in the coordinates of the page, not of a frame.
    return { data: unique, els: els.map((group) => group.filter((el) => el.ownerDocument === document)) };
  }, { controlBoxSource: CONTROL_BOX_SOURCE, labelSource: LABEL, notMain: NOT_MAIN.source }), (data) => data);
}

export async function extractInputStyles(page: Page): Promise<any> {
  return remember(await page.evaluateHandle(({ controlBoxSource }) => {
    const controlBox = new Function(controlBoxSource + '\nreturn controlBox;')();
    const inputs = Array.from(
      document.querySelectorAll(`
        input[type="text"],
        input[type="email"],
        input[type="password"],
        input[type="search"],
        input[type="tel"],
        input[type="url"],
        input[type="number"],
        input[type="checkbox"],
        input[type="radio"],
        textarea,
        select,
        [role="textbox"],
        [role="searchbox"],
        [role="combobox"],
        [contenteditable="true"]
      `)
    );

    const inputGroups = { text: [], checkbox: [], radio: [], select: [] };

    inputs.forEach((input) => {
      const computed = getComputedStyle(input);
      const rect = input.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0 || computed.display === 'none' || computed.visibility === 'hidden') return;

      let inputType = 'text';
      if (input.tagName === 'SELECT') inputType = 'select';
      else if ((input as any).type === 'checkbox') inputType = 'checkbox';
      else if ((input as any).type === 'radio') inputType = 'radio';

      const specificType = (input as any).type || input.tagName.toLowerCase();

      const el = input as HTMLElement;
      let wasActive = document.activeElement;
      while (wasActive?.shadowRoot?.activeElement) wasActive = wasActive.shadowRoot.activeElement;
      const inlineStyle = el.getAttribute('style');
      const lentTabindex = !el.hasAttribute('tabindex') && el.tabIndex < 0;
      if (lentTabindex) el.setAttribute('tabindex', '-1');
      el.style.setProperty('transition', 'none', 'important');
      if (wasActive === el) el.blur();

      const look = (cs: CSSStyleDeclaration) => ({
        backgroundColor: cs.backgroundColor,
        color: cs.color,
        border: cs.border || `${cs.borderWidth} ${cs.borderStyle} ${cs.borderColor}`,
        boxShadow: cs.boxShadow,
        outline: cs.outline,
      });
      const defaultLook = look(computed);
      const defaultState = {
        backgroundColor: defaultLook.backgroundColor,
        color: defaultLook.color,
        border: defaultLook.border,
        borderRadius: computed.borderRadius,
        padding: computed.padding,
        boxShadow: defaultLook.boxShadow,
        outline: defaultLook.outline,
      };

      el.focus({ preventScroll: true });
      let focusState = null;
      if (document.activeElement === el) {
        const changed = Object.entries(look(getComputedStyle(el))).filter(([k, v]) => v !== defaultLook[k]);
        if (changed.length) focusState = Object.fromEntries(changed);
      }
      el.blur();
      if (wasActive instanceof HTMLElement && wasActive !== document.body) wasActive.focus({ preventScroll: true });
      // Chromium leaves style="" when a changed style is removed before it is written out.
      el.setAttribute('style', inlineStyle ?? '');
      if (inlineStyle === null) el.removeAttribute('style');
      if (lentTabindex) el.removeAttribute('tabindex');

      const singleLine = ['INPUT', 'SELECT'].includes(input.tagName)
        || (input.hasAttribute('role') && input.getAttribute('aria-multiline') !== 'true');
      inputGroups[inputType].push({
        el: input,
        specificType,
        box: singleLine ? controlBox(computed, rect.height) : null,
        states: { default: defaultState, focus: focusState },
      });
    });

    const deduplicateGroup = (group) => {
      const seen = new Map();
      for (const { el, ...item } of group) {
        const key = `${item.states.default.border}|${item.states.default.borderRadius}|${item.states.default.backgroundColor}|${item.box?.height}`;
        const kept = seen.get(key);
        if (!kept) seen.set(key, { data: { ...item, types: [item.specificType] }, els: [el] });
        else {
          kept.els.push(el);
          if (!kept.data.types.includes(item.specificType)) kept.data.types.push(item.specificType);
        }
      }
      for (const { data, els } of seen.values()) if (els.every((el) => el.matches(':disabled, [aria-disabled="true"]'))) data.disabled = true;
      return Array.from(seen.values());
    };

    const groups = {
      text: deduplicateGroup(inputGroups.text).slice(0, 5),
      checkbox: deduplicateGroup(inputGroups.checkbox).slice(0, 3),
      radio: deduplicateGroup(inputGroups.radio).slice(0, 3),
      select: deduplicateGroup(inputGroups.select).slice(0, 3),
    };
    return {
      data: Object.fromEntries(Object.entries(groups).map(([type, kept]) => [type, kept.map((k) => k.data)])),
      els: Object.values(groups).flat().map((k) => k.els),
    };
  }, { controlBoxSource: CONTROL_BOX_SOURCE }), (data) => Object.values(data).flat());
}

export async function extractLinkStyles(page: Page): Promise<any[]> {
  return remember(await page.evaluateHandle(() => {
    const links = Array.from(document.querySelectorAll(`a, [role="link"], [aria-current]`));
    const uniqueStyles = new Map();
    const els = new Map();

    const _lcCanvas = document.createElement('canvas');
    _lcCanvas.width = _lcCanvas.height = 1;
    const _lcCtx = _lcCanvas.getContext('2d');
    const normalizeColor = (color) => {
      try {
        const m = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*[\d.]+)?\)/);
        if (m) return `#${parseInt(m[1]).toString(16).padStart(2,'0')}${parseInt(m[2]).toString(16).padStart(2,'0')}${parseInt(m[3]).toString(16).padStart(2,'0')}`;
        if (/^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase();
        if (_lcCtx) {
          _lcCtx.clearRect(0, 0, 1, 1);
          _lcCtx.fillStyle = 'rgba(0,0,0,0)';
          _lcCtx.fillStyle = color;
          _lcCtx.fillRect(0, 0, 1, 1);
          const [r, g, b, a] = _lcCtx.getImageData(0, 0, 1, 1).data;
          if (a > 0) return `#${r.toString(16).padStart(2,'0')}${g.toString(16).padStart(2,'0')}${b.toString(16).padStart(2,'0')}`;
        }
        return color.toLowerCase();
      } catch { return color.toLowerCase(); }
    };

    links.forEach((link) => {
      const computed = getComputedStyle(link);
      const rect = link.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0 || computed.display === 'none' || computed.visibility === 'hidden') return;

      const key = normalizeColor(computed.color);

      if (!uniqueStyles.has(key)) {
        uniqueStyles.set(key, {
          color: computed.color,
          textDecoration: computed.textDecoration,
          fontWeight: computed.fontWeight,
          states: {
            default: { color: computed.color, textDecoration: computed.textDecoration },
          },
        });
        els.set(key, [link]);
      } else {
        const existing = uniqueStyles.get(key);
        els.get(key).push(link);
        if (!existing.states.default.textDecoration || existing.states.default.textDecoration === 'none') {
          if (computed.textDecoration && computed.textDecoration !== 'none') {
            existing.states.default.textDecoration = computed.textDecoration;
          }
        }
      }
    });

    return { data: Array.from(uniqueStyles.values()).slice(0, 8), els: Array.from(els.values()).slice(0, 8) };
  }), (data) => data);
}

export async function extractBadgeStyles(page: Page): Promise<any> {
  const { all, byVariant } = await remember(await page.evaluateHandle((labelSource) => {
    const { familyName } = new Function(labelSource + '\nreturn { familyName };')();
    const badges = Array.from(
      document.querySelectorAll(`
        [class*="badge"], [class*="tag"], [class*="pill"], [class*="chip"],
        [class*="label"]:not(label), [role="status"],
        .badge, .tag, .pill, .chip, .label:not(label)
      `)
    );

    const badgeStyles = [];
    const seenStyles = new Map();
    const els = [];

    badges.forEach((badge) => {
      const computed = getComputedStyle(badge);
      const rect = badge.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0 || computed.display === 'none' || computed.visibility === 'hidden') return;

      const width = rect.width;
      const height = rect.height;
      const fontSize = parseFloat(computed.fontSize);
      if (width > 200 || height > 60 || fontSize > 16) return;

      const bg = computed.backgroundColor;
      const border = computed.border;
      const borderWidth = computed.borderWidth;
      const hasBorder = borderWidth && parseFloat(borderWidth) > 0 && border !== 'none';
      const hasBackground = bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent';
      if (!hasBackground && !hasBorder) return;

      const paddingTop = parseFloat(computed.paddingTop);
      const paddingBottom = parseFloat(computed.paddingBottom);
      const paddingLeft = parseFloat(computed.paddingLeft);
      const paddingRight = parseFloat(computed.paddingRight);
      if ((paddingTop + paddingBottom) / 2 > 16 || (paddingLeft + paddingRight) / 2 > 24) return;

      const className = typeof badge.className === 'string' ? badge.className : (badge as any).className.baseVal || '';
      const hasSemanticClass = /badge|tag|pill|chip|label|status/i.test(className);
      const hasSemanticRole = badge.getAttribute('role') === 'status';
      const borderRadius = parseFloat(computed.borderRadius);
      const isRounded = borderRadius > height / 3;

      const bgColor = computed.backgroundColor;
      let variant = 'neutral';
      if (bgColor.includes('255, 0, 0') || bgColor.includes('220, 53, 69') || bgColor.includes('239, 68, 68')) variant = 'error';
      else if (bgColor.includes('255, 193, 7') || bgColor.includes('251, 191, 36') || bgColor.includes('245, 158, 11')) variant = 'warning';
      else if (bgColor.includes('40, 167, 69') || bgColor.includes('34, 197, 94') || bgColor.includes('16, 185, 129')) variant = 'success';
      else if (bgColor.includes('0, 123, 255') || bgColor.includes('59, 130, 246') || bgColor.includes('37, 99, 235')) variant = 'info';

      let styleType = 'filled';
      if (!hasBackground && hasBorder) styleType = 'outline';
      else if (hasBackground) {
        const rgbMatch = bgColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        if (rgbMatch) {
          const [, r, g, b] = rgbMatch.map(Number);
          if (r > 240 && g > 240 && b > 240) styleType = 'subtle';
        }
      }

      const confidence = (hasSemanticClass || hasSemanticRole) ? 'high' : 'medium';
      const styleKey = `${bgColor}-${computed.color}-${borderRadius}-${styleType}`;

      if (!seenStyles.has(styleKey)) {
        badgeStyles.push({
          backgroundColor: bgColor,
          color: computed.color,
          padding: computed.padding,
          borderRadius: computed.borderRadius,
          border: computed.border,
          fontFamily: familyName(computed.fontFamily.split(',')[0].replace(/["']/g, '').trim()),
          fontSize: computed.fontSize,
          fontWeight: computed.fontWeight,
          lineHeight: computed.lineHeight,
          textTransform: computed.textTransform,
          letterSpacing: computed.letterSpacing,
          variant,
          styleType,
          isRounded,
          classes: className.substring(0, 50),
          confidence,
        });
        seenStyles.set(styleKey, els.length);
        els.push([badge]);
      } else els[seenStyles.get(styleKey)].push(badge);
    });

    return { data: badgeStyles, els };
  }, LABEL), (data) => data).then((styles) => ({
    all: styles.slice(0, 20),
    byVariant: Object.fromEntries(['error', 'warning', 'success', 'info', 'neutral'].map((variant) => [variant, styles.filter((b) => b.variant === variant)])),
  }));
  return { all, byVariant };
}

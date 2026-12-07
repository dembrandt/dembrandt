import { CONTROL_BOX_SOURCE } from './control-box.js';

export async function extractButtonStyles(page) {
  return await page.evaluate(({ controlBoxSource }) => {
    const controlBox = new Function(controlBoxSource + '\nreturn controlBox;')();
    // Only real interactive buttons — not tabs, menus, dropdowns
    const candidates = Array.from(document.querySelectorAll(
      'button, a[href], [role="button"]'
    ));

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
        if (el.closest('[role="tablist"], [role="menu"], [role="menubar"], nav, footer')) continue;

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
        const aboveFold = rect.top < window.innerHeight;

        // Score by prominence
        let score = 0;
        if (el.tagName === 'BUTTON') score += 30;
        if (role === 'button') score += 20;
        if (hasBackground) score += 20;
        if (hasBorder && !hasBackground) score += 10;
        if (aboveFold) score += 15;
        if (rect.top < 300) score += 10;

        // Skip buttons with no visible text
        const text = el.textContent?.trim().replace(/\s+/g, ' ') || '';
        if (text.length === 0) continue;

        // Skip fully transparent backgrounds with no border (ghost-only inherited bg)
        if (!hasBackground && !hasBorder) continue;

        results.push({
          el,
          score,
          state: {
            backgroundColor: bg,
            backgroundImage: gradient,
            color: computed.color,
            padding: computed.padding,
            borderRadius: computed.borderRadius,
            border: `${computed.borderWidth} ${computed.borderStyle} ${computed.borderColor}`,
            boxShadow: computed.boxShadow !== 'none' ? computed.boxShadow : undefined,
            fontSize: computed.fontSize,
            fontWeight: computed.fontWeight,
          },
          box: controlBox(computed, rect.height),
          text: text.slice(0, 40),
        });
      } catch {}
    }

    // Sort by score, deduplicate by visual fingerprint
    results.sort((a, b) => b.score - a.score);

    const seen = new Set();
    const unique = [];
    for (const r of results) {
      const s = r.state;
      const key = `${s.backgroundColor}|${s.backgroundImage}|${s.color}|${s.borderRadius}|${s.border}|${s.padding}|${s.fontSize}`;
      if (!seen.has(key)) {
        seen.add(key);
        unique.push({
          states: { default: s },
          fontWeight: s.fontWeight,
          fontSize: s.fontSize,
          box: r.box,
          text: r.text,
          confidence: r.score >= 40 ? 'high' : 'medium',
        });
      }
      if (unique.length >= 8) break;
    }

    return unique;
  }, { controlBoxSource: CONTROL_BOX_SOURCE });
}

export async function extractInputStyles(page) {
  return await page.evaluate(({ controlBoxSource }) => {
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

      const defaultState = {
        backgroundColor: computed.backgroundColor,
        color: computed.color,
        border: computed.border || `${computed.borderWidth} ${computed.borderStyle} ${computed.borderColor}`,
        borderRadius: computed.borderRadius,
        padding: computed.padding,
        boxShadow: computed.boxShadow,
        outline: computed.outline,
      };

      let focusState = null;
      try {
        const sheets = Array.from(document.styleSheets);
        const className = typeof input.className === 'string' ? input.className : (input as any).className.baseVal || '';
        const classes = className.split(' ').filter(c => c);
        for (const sheet of sheets) {
          try {
            const rules = Array.from(sheet.cssRules || []) as any[];
            for (const rule of rules) {
              if (rule.selectorText) {
                const matchesInput = classes.some(cls => rule.selectorText.includes(`.${cls}`)) ||
                  rule.selectorText.includes(input.tagName.toLowerCase()) ||
                  ((input as any).type && rule.selectorText.includes(`[type="${(input as any).type}"]`));
                if (matchesInput && rule.selectorText.includes(':focus')) {
                  if (!focusState) focusState = {};
                  if (rule.style.backgroundColor) focusState.backgroundColor = rule.style.backgroundColor;
                  if (rule.style.color) focusState.color = rule.style.color;
                  if (rule.style.border) focusState.border = rule.style.border;
                  if (rule.style.borderColor) focusState.borderColor = rule.style.borderColor;
                  if (rule.style.boxShadow) focusState.boxShadow = rule.style.boxShadow;
                  if (rule.style.outline) focusState.outline = rule.style.outline;
                }
              }
            }
          } catch (e) {}
        }
      } catch (e) {}

      const singleLine = ['INPUT', 'SELECT'].includes(input.tagName)
        || (input.hasAttribute('role') && input.getAttribute('aria-multiline') !== 'true');
      inputGroups[inputType].push({
        specificType,
        box: singleLine ? controlBox(computed, rect.height) : null,
        states: { default: defaultState, focus: focusState },
      });
    });

    const deduplicateGroup = (group) => {
      const seen = new Map();
      for (const item of group) {
        const key = `${item.states.default.border}|${item.states.default.borderRadius}|${item.states.default.backgroundColor}|${item.box?.height}`;
        const kept = seen.get(key);
        if (!kept) seen.set(key, { ...item, types: [item.specificType] });
        else if (!kept.types.includes(item.specificType)) kept.types.push(item.specificType);
      }
      return Array.from(seen.values());
    };

    return {
      text: deduplicateGroup(inputGroups.text).slice(0, 5),
      checkbox: deduplicateGroup(inputGroups.checkbox).slice(0, 3),
      radio: deduplicateGroup(inputGroups.radio).slice(0, 3),
      select: deduplicateGroup(inputGroups.select).slice(0, 3),
    };
  }, { controlBoxSource: CONTROL_BOX_SOURCE });
}

export async function extractLinkStyles(page) {
  return await page.evaluate(() => {
    const links = Array.from(document.querySelectorAll(`a, [role="link"], [aria-current]`));
    const uniqueStyles = new Map();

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
        let hoverState = null;
        try {
          const sheets = Array.from(document.styleSheets);
          const className = typeof link.className === 'string' ? link.className : (link as any).className.baseVal || '';
          const classes = className.split(' ').filter(c => c);
          for (const sheet of sheets) {
            try {
              const rules = Array.from(sheet.cssRules || []) as any[];
              for (const rule of rules) {
                if (rule.selectorText) {
                  const matchesLink = classes.some(cls => rule.selectorText.includes(`.${cls}`)) ||
                    rule.selectorText.includes('a:hover');
                  if (matchesLink && rule.selectorText.includes(':hover')) {
                    if (!hoverState) hoverState = {};
                    if (rule.style.color) hoverState.color = rule.style.color;
                    if (rule.style.textDecoration) hoverState.textDecoration = rule.style.textDecoration;
                  }
                }
              }
            } catch (e) {}
          }
        } catch (e) {}

        uniqueStyles.set(key, {
          color: computed.color,
          textDecoration: computed.textDecoration,
          fontWeight: computed.fontWeight,
          states: {
            default: { color: computed.color, textDecoration: computed.textDecoration },
            hover: hoverState,
          },
        });
      } else {
        const existing = uniqueStyles.get(key);
        if (!existing.states.default.textDecoration || existing.states.default.textDecoration === 'none') {
          if (computed.textDecoration && computed.textDecoration !== 'none') {
            existing.states.default.textDecoration = computed.textDecoration;
          }
        }
      }
    });

    return Array.from(uniqueStyles.values()).slice(0, 8);
  });
}

export async function extractBadgeStyles(page) {
  return await page.evaluate(() => {
    const badges = Array.from(
      document.querySelectorAll(`
        [class*="badge"], [class*="tag"], [class*="pill"], [class*="chip"],
        [class*="label"]:not(label), [role="status"],
        .badge, .tag, .pill, .chip, .label:not(label)
      `)
    );

    const badgeStyles = [];
    const seenStyles = new Map();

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
        seenStyles.set(styleKey, true);
      }
    });

    const grouped = {
      error: badgeStyles.filter(b => b.variant === 'error'),
      warning: badgeStyles.filter(b => b.variant === 'warning'),
      success: badgeStyles.filter(b => b.variant === 'success'),
      info: badgeStyles.filter(b => b.variant === 'info'),
      neutral: badgeStyles.filter(b => b.variant === 'neutral'),
    };

    return { all: badgeStyles.slice(0, 20), byVariant: grouped };
  });
}

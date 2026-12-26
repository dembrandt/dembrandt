/** Runs in the page, so it must stay self-contained. The gradient or picture that covers a box, not an icon or a hairline drawn in it. */
export const PAINTED = `
  const topLevel = (value) => {
    const parts = [''];
    let depth = 0;
    for (const ch of value) {
      depth += ch === '(' ? 1 : ch === ')' ? -1 : 0;
      if (ch === ',' && !depth) parts.push(''); else parts[parts.length - 1] += ch;
    }
    return parts.map((part) => part.trim());
  };
  const paintedImage = (el) => imageOf(el) ?? imageOf(el, '::before') ?? imageOf(el, '::after');
  const imageOf = (el, part) => {
    const s = getComputedStyle(el, part);
    if (s.backgroundImage === 'none') return null;
    const box = el.getBoundingClientRect();
    if (part && (s.content === 'none' || !/absolute|fixed/.test(s.position) || parseFloat(s.opacity) < 0.5 || s.visibility !== 'visible' || s.transform !== 'none' || s.scale !== 'none' || s.translate !== 'none' || s.clipPath !== 'none' || (s.maskImage || s.webkitMaskImage) !== 'none'
      || parseFloat(s.width) * parseFloat(s.height) < box.width * box.height * 0.9)) return null;
    const [sizes, repeats, clips] = [s.backgroundSize, s.backgroundRepeat, s.backgroundClip].map(topLevel);
    for (const [i, layer] of topLevel(s.backgroundImage).entries()) {
      if (layer === 'none' || clips[i % clips.length] === 'text') continue;
      const gradient = /^[a-z-]*gradient\\(/.test(layer);
      const stops = gradient ? layer.match(/[a-z]+\\([^()]*\\)/g) || [] : [];
      if (gradient && !stops.some((c) => !/[,/]\\s*0(\\.0\\d*)?\\)$/.test(c) || /^(rgb|hsl)\\(/.test(c))) continue;
      const size = sizes[i % sizes.length].split(' ');
      const share = (part, full) => !part || part === 'auto' ? 1 : part.endsWith('%') ? parseFloat(part) / 100 : parseFloat(part) / (full || 1);
      const tiled = repeats[i % repeats.length] === 'repeat';
      const whole = gradient ? tiled && size[0] === 'auto' || share(size[0], box.width) * share(size[1], box.height) >= 0.5
        : tiled || size[0] === 'cover' || size[0] === 'contain' || size[0].endsWith('%') && parseFloat(size[0]) >= 70;
      if (whole) return { image: gradient && layer.length <= 1500 ? layer : 'image', stops: gradient ? stops : null, tiled };
    }
    return null;
  };
`;

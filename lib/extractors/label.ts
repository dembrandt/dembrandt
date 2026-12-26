/** Build tools add a hash to the family name, and it changes with every build. */
export function familyName(name: string): string {
  return name.replace(/-[0-9a-f]{16}$/, '').replace(/^__(.+)_[0-9a-f]{6}$/, (_, inner) => inner.replace(/_/g, ' '));
}

/** Runs in the page, so it must stay self-contained. `deepest` is the element that holds the words of a control. */
export const LABEL = `
  const words = (el) => (el.innerText || '').trim().replace(/\\s+/g, ' ');
  const shown = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  // Words for screen readers only, and icon names set in an icon font, are not what a reader sees.
  const seen = (el) => shown(el) && el.getBoundingClientRect().width > 2 && !/^[a-z]+(_[a-z]+)+$/.test(words(el))
    && !/icon|symbol|awesome|glyph/i.test(getComputedStyle(el).fontFamily.split(',')[0]) && !/inset\\((50|100)%/.test(getComputedStyle(el).clipPath);
  const worded = (n) => {
    if ([...n.childNodes].some((c) => c.nodeType === 3 && /[\\p{L}\\p{N}]/u.test(c.data))) return undefined;
    const inside = [...n.children].filter((c) => seen(c) && words(c));
    return inside.length === 1 ? inside[0] : inside.find((c) => words(c).length > words(n).length * 0.8);
  };
  const deepest = (el) => { let n = el; for (let next = n; next; next = worded(n)) n = next; return n; };
  const familyName = ${familyName};
`;

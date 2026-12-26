/** Build tools add a hash to the family name, and it changes with every build. */
export function familyName(name: string): string {
  return name.replace(/-[0-9a-f]{16}$/, '').replace(/^__(.+)_[0-9a-f]{6}$/, (_, inner) => inner.replace(/_/g, ' '));
}

/** Runs in the page, so it must stay self-contained. `deepest` is the element that holds the words of a control. */
export const LABEL = `
  const words = (el) => (el.innerText || '').trim().replace(/\\s+/g, ' ');
  const shown = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  // Words for screen readers only, and icon names set in an icon font, are not what a reader sees.
  const seen = (el) => shown(el) && el.getBoundingClientRect().width > 2 && !/icon|symbol|awesome|glyph/i.test(getComputedStyle(el).fontFamily.split(',')[0]);
  const worded = (n) => {
    const inside = [...n.children].filter((c) => seen(c) && words(c));
    const alone = inside.length === 1 && ![...n.childNodes].some((c) => c.nodeType === 3 && c.data.trim());
    return alone ? inside[0] : inside.find((c) => words(c).length > words(n).length * 0.8);
  };
  const deepest = (el) => { let n = el; for (let next = n; next; next = worded(n)) n = next; return n; };
  const familyName = ${familyName};
`;

import { readFileSync } from 'node:fs';

const { $extensions, ...groups } = JSON.parse(readFileSync(process.argv[2] ?? 'tokens.json', 'utf8'));
const mapValues = (object, change) => Object.fromEntries(Object.entries(object).map(([key, value]) => [key, change(value, key)]));

/** Tokens Studio reads colors and sizes as text, a bare line height as pixels, and only the named font weights. */
function plain(value, key) {
  if (key === 'lineHeight') return `${Number((value * 100).toFixed(2))}%`;
  if (key === 'fontWeight' && ![350, 950].includes(value)) return Math.min(900, Math.max(100, Math.round(value / 100) * 100));
  if (Array.isArray(value)) return value.map((item) => plain(item));
  if (value === null || typeof value !== 'object') return value;
  if ('unit' in value) return `${value.value}${value.unit}`;
  if (!('colorSpace' in value)) return mapValues(value, plain);
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(value.hex.slice(at, at + 2), 16));
  return value.alpha === undefined ? value.hex : `rgba(${r}, ${g}, ${b}, ${value.alpha})`;
}

const convert = (node) => ('$value' in node ? { ...node, $value: plain(node.$value) } : mapValues(node, convert));

console.log(JSON.stringify({ dembrandt: convert(groups) }, null, 2));

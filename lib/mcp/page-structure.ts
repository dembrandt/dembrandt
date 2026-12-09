import { takeDom } from '../dom/sidecar.js';
import type { Extraction } from './options.js';

export const MAX_DOM_CHARS = 80_000;

export function pageStructure(data: Extraction) {
  const dom = takeDom(data);
  if (dom && dom.length > MAX_DOM_CHARS) {
    const cut = dom.slice(0, dom.lastIndexOf('\n', MAX_DOM_CHARS) + 1);
    return { url: data.url, snapshotId: data.meta?.snapshotId, dom: cut, truncated: true, fullChars: dom.length };
  }
  if (dom) return { url: data.url, snapshotId: data.meta?.snapshotId, dom };
  const reason = data.meta?.errors?.find((e) => e.stage === 'dom')?.reason;
  return { url: data.url, dom: null, error: `The page structure could not be read${reason ? `: ${reason}` : '.'}` };
}

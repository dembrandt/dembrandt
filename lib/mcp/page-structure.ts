import { readDom } from '../dom/sidecar.js';
import type { Extraction, ExtractionRequest } from './options.js';

export const MAX_DOM_CHARS = 80_000;

export function pageStructure(data: Extraction) {
  const dom = readDom(data);
  if (dom && dom.length > MAX_DOM_CHARS) {
    const lineEnd = dom.lastIndexOf('\n', MAX_DOM_CHARS - 1);
    const hard = MAX_DOM_CHARS - (/[\uD800-\uDBFF]/.test(dom[MAX_DOM_CHARS - 1]) ? 1 : 0);
    const cut = dom.slice(0, lineEnd >= MAX_DOM_CHARS / 2 ? lineEnd + 1 : hard);
    return { url: data.url, snapshotId: data.meta?.snapshotId, dom: cut, truncated: true, fullChars: dom.length };
  }
  if (dom) return { url: data.url, snapshotId: data.meta?.snapshotId, dom };
  const reason = data.meta?.errors?.find((e) => e.stage === 'dom')?.reason;
  return { url: data.url, dom: null, error: `The page structure could not be read${reason ? `: ${reason}` : '.'}` };
}

/** A run reads the dark theme, the mobile viewport, contrast and page structure only when asked to, so a later read can want more than it holds. */
export function missingFromRun(data: Extraction, asked: ExtractionRequest): string | null {
  if (asked.dom && !readDom(data) && !data.meta?.errors?.some((e) => e.stage === 'dom')) {
    return 'That run did not read the page structure. Call get_page_structure with url; its job_id then works with every tool.';
  }
  if (asked.darkMode && !data.meta?.flags?.darkMode) return 'That run did not read the dark theme. Call again with url and darkMode: true.';
  if (asked.mobile && !data.meta?.flags?.mobile) return 'That run did not read the mobile viewport. Call again with url and mobile: true.';
  if (asked.wcag && !data.wcag) return 'That run did not measure contrast. Call again with url and wcag: true.';
  return null;
}

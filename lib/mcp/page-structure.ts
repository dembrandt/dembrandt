import { takeDom } from '../dom/sidecar.js';
import type { Extraction } from './options.js';

/** What get_page_structure returns: the dom.yaml text the CLI writes with --dom. */
export function pageStructure(data: Extraction) {
  const dom = takeDom(data);
  if (dom) return { url: data.url, snapshotId: data.meta?.snapshotId, dom };
  const reason = data.meta?.errors?.find((e) => e.stage === 'dom')?.reason;
  return { url: data.url, dom: null, error: `The page structure could not be read${reason ? `: ${reason}` : '.'}` };
}

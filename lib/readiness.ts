import type { Page } from 'playwright';

export interface MutationSample {
  type: string;
  attributeName?: string | null;
}

export type SettleEnd = 'quiet' | 'cap' | 'error';

export interface ReadinessPhase {
  ms: number;
  networkIdle: boolean;
  fontsSettled: boolean;
  endedBy: SettleEnd;
}

// Serialized into the page by source, so it must stay self-contained: no imports, no outer references.
export function isContentMutation(m: MutationSample): boolean {
  if (m.type !== 'attributes') return true;
  return ['class', 'src', 'href', 'hidden', 'data-theme'].includes(m.attributeName ?? '');
}

function settleInPage(isContent: (m: MutationSample) => boolean, quietMs: number, remaining: number): Promise<SettleEnd> {
  return new Promise((resolve) => {
    const target = document.body || document.documentElement;
    if (!target) return resolve('error');
    let quiet: ReturnType<typeof setTimeout>;
    const finish = (end: SettleEnd) => {
      try { obs.disconnect(); } catch {}
      clearTimeout(quiet);
      clearTimeout(cap);
      resolve(end);
    };
    const arm = () => { clearTimeout(quiet); quiet = setTimeout(() => finish('quiet'), quietMs); };
    const obs = new MutationObserver((records) => { if (records.some(isContent)) arm(); });
    obs.observe(target, { childList: true, subtree: true, attributes: true, characterData: true });
    arm();
    const cap = setTimeout(() => finish('cap'), remaining);
  });
}

export function settleScript(quietMs: number, remaining: number): string {
  return `(${settleInPage.toString()})(${isContentMutation.toString()}, ${quietMs}, ${remaining})`;
}

/** Nothing is loading or changing. A timer or an open socket can still bring content later. */
export function isFinished(phase: ReadinessPhase): boolean {
  return phase.networkIdle && phase.fontsSettled && phase.endedBy === 'quiet';
}

/**
 * Resolves once the network is idle, web fonts are loaded and the DOM stops changing content,
 * or at capMs. Every error is swallowed: readiness is best-effort and must never abort extraction.
 */
export async function waitForSettled(page: Page, capMs: number, quietMs = 500): Promise<ReadinessPhase> {
  const start = Date.now();
  const left = () => Math.max(250, capMs - (Date.now() - start));
  let networkIdle = false;
  let fontsSettled = false;
  let endedBy: SettleEnd = 'error';
  try { await page.waitForLoadState('networkidle', { timeout: capMs }); networkIdle = true; } catch {}
  // fonts.ready can hang on a stalled font request, so it races the remaining budget.
  let budget: ReturnType<typeof setTimeout> | undefined;
  try {
    fontsSettled = await Promise.race([
      page.evaluate(() => Promise.resolve(document.fonts?.ready).then(() => true)),
      new Promise<boolean>((r) => { budget = setTimeout(() => r(false), left()); }),
    ]);
  } catch {} finally { clearTimeout(budget); }
  try { endedBy = await page.evaluate(settleScript(quietMs, left())) as SettleEnd; } catch {}
  return { ms: Date.now() - start, networkIdle, fontsSettled, endedBy };
}

/** Resolves once the DOM stops changing content, whatever the network still does. */
export async function waitForQuiet(page: Page, capMs: number, quietMs: number): Promise<ReadinessPhase> {
  const start = Date.now();
  const endedBy = await page.evaluate(settleScript(quietMs, capMs)).catch(() => 'error') as SettleEnd;
  return { ms: Date.now() - start, networkIdle: false, fontsSettled: false, endedBy };
}

/** --compare: diff the run against a local baseline file, offline and deterministic. */

import { existsSync, readFileSync } from "fs";
import { computeDrift } from "./drift.js";
import { isExtraction } from "./normalize.js";
import type { BrandingResult } from "./types.js";
import type { DriftReport } from "./drift.js";

export interface CompareResult {
  report: DriftReport;
  source: string;
  mode: "local";
}

export interface CompareDeps {
  isFile?: (p: string) => boolean;
  readFile?: (p: string, enc: "utf-8") => string;
}

/** Resolve a `--compare <file>` into a drift report. */
export async function resolveCompare(
  arg: string,
  candidate: BrandingResult,
  deps: CompareDeps = {},
): Promise<CompareResult> {
  const isFile = deps.isFile ?? existsSync;
  const readFile = deps.readFile ?? (readFileSync as (p: string, enc: "utf-8") => string);

  if (!isFile(arg)) throw new Error(`baseline file not found: ${arg}`);

  let baseline: BrandingResult;
  try {
    baseline = JSON.parse(readFile(arg, "utf-8")) as BrandingResult;
  } catch (err) {
    throw new Error(
      `baseline ${arg} is not a dembrandt JSON extraction ` +
      `(${(err as Error).message}). Create one with --save-output or --json-only`,
      { cause: err }
    );
  }
  // Valid JSON is not the same as an extraction. Without this, a truncated
  // download or a wrong path that happens to hit another JSON file reads as
  // an empty baseline: every token counts as added, the run reports total
  // drift and exits 1, and the reader goes looking for a design change that
  // never happened. A broken baseline is an extraction failure, not drift.
  if (!isExtraction(baseline)) {
    throw new Error(
      `baseline ${arg} is not a dembrandt JSON extraction (no "colors" block). ` +
      `Create one with --save-output or --json-only`
    );
  }

  return { report: computeDrift(baseline, candidate), source: arg, mode: "local" };
}

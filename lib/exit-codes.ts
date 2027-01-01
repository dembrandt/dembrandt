/**
 * CI exit-code contract. A pipeline branches on these to tell apart "design
 * drifted" (review the diff) from "extraction broke" (retry / investigate):
 *   0  success / stable      1  drift detected (--compare)
 *   2  extraction failure, a host that does not resolve, or a block page    3  cloud sync failed (--key; extraction itself is fine)
 *   4  skipped: robots.txt refused the target (DEMBRANDT_ENFORCE_ROBOTS=1)
 *   67 navigation/connection timeout (retryable, try --slow)
 *
 * Kept in its own module (not index.ts, which runs the CLI on import) so the
 * classifier is importable and unit-testable without spawning a subprocess.
 * Consumers (dembrandt-next/.github/workflows/drift.yml) depend on these values;
 * changing one is a breaking change to the gate.
 */

export const EXIT = { OK: 0, DRIFT: 1, RUNTIME: 2, SYNC_FAILED: 3, ROBOTS_DENIED: 4, TIMEOUT: 67 } as const;

/** Stable failure code surfaced to CI alongside the numeric exit. */
export type ErrorCode = "NAVIGATION_TIMEOUT" | "HOST_NOT_FOUND" | "PAGE_BLOCKED" | "ROBOTS_DENIED" | "EXTRACTION_FAILED";

/**
 * Classify an extraction failure into a stable {code, exit} for CI consumers.
 * A host that does not resolve is a RUNTIME failure, since a retry cannot fix it;
 * other network and timeout errors map to the retryable TIMEOUT exit. Reads only
 * `err.code` and `err.message`, so a bare string or a malformed error never throws.
 */
export function classifyError(err: unknown): { code: ErrorCode; exit: number } {
  if ((err as { code?: unknown })?.code === "PAGE_BLOCKED") return { code: "PAGE_BLOCKED", exit: EXIT.RUNTIME };
  if ((err as { code?: unknown })?.code === "ROBOTS_DENIED") return { code: "ROBOTS_DENIED", exit: EXIT.ROBOTS_DENIED };
  const m = String((err as { message?: unknown })?.message ?? "");
  if (/ENOTFOUND|ERR_NAME_NOT_RESOLVED/i.test(m)) {
    return { code: "HOST_NOT_FOUND", exit: EXIT.RUNTIME };
  }
  if (/Timeout|net::ERR_|ECONNREFUSED|ETIMEDOUT/i.test(m)) {
    return { code: "NAVIGATION_TIMEOUT", exit: EXIT.TIMEOUT };
  }
  return { code: "EXTRACTION_FAILED", exit: EXIT.RUNTIME };
}

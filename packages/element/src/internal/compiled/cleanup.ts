/**
 * Run every cleanup even when one throws; surface the FIRST error only. This is
 * how teardown preserves the original resource/range error instead of letting a
 * later root-scope cleanup replace it. The rule itself lives in
 * `first-error.ts` (`FirstErrorSink`); this module keeps the cleanup-list
 * spelling its callers import.
 */
import { runAllKeepingFirstError } from './first-error.ts';

/** Run every cleanup, then rethrow the first failure (later ones are dropped). */
export function captureCleanupFailures(cleanups: readonly (() => void)[]): void {
  runAllKeepingFirstError(cleanups);
}

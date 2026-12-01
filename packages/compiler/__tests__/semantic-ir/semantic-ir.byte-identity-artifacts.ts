/**
 * Byte-identity artifact helpers shared by the corpus modules and the capture
 * helpers (test-ceiling split out of `semantic-ir.byte-identity-testlib.ts`).
 */

import { createHash } from 'node:crypto';

/**
 * Key-sorted JSON so an object's property order is never the thing a digest
 * depends on (the emitted TEXT is compared verbatim by its own digest).
 */
export function stableJson(value: unknown): string {
  const seen = JSON.stringify(value, (_key, inner: unknown) => {
    if (inner === null || typeof inner !== 'object' || Array.isArray(inner)) return inner;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(inner as Record<string, unknown>).sort()) {
      sorted[key] = (inner as Record<string, unknown>)[key];
    }
    return sorted;
  });
  return seen === undefined ? 'undefined' : seen;
}

/** sha256 of one artifact text. */
export function artifactDigest(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

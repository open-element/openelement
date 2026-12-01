/**
 * The synthetic marker text protocol for expression lowering, extracted
 * verbatim from `expression-lowering.ts` (Alpha18 wave 5, L2).
 *
 * The lowering prints an expression tree once and resolves node-start anchors
 * from namespaced synthetic comments: `markerNamespaceFor` derives a
 * compile-specific namespace from the authored text, `scanLoweringMarkers`
 * validates the one-start/one-end marker pairing, and `stripMarkers` removes
 * the marker ranges while building the prefix-sum index that maps a marked
 * offset back to the stripped text. The print/transform pipeline that consumes
 * them stays in `expression-lowering.ts`, which re-exports this module's
 * surface so the entry's exports are unchanged.
 */

import ts from 'typescript';

/** Prefix of the synthetic marker namespace (derived from the source hash). */
const MARKER_PREFIX = '__oe_lm_';

/** One observed synthetic marker occurrence (internal test seam). */
export interface MarkerOccurrence {
  readonly kind: 's' | 'e';
  readonly id: number;
  readonly start: number;
  readonly end: number;
}

/** The result of one marker scan (internal test seam). */
export interface MarkerScan {
  readonly occurrences: readonly MarkerOccurrence[];
  readonly diagnostics: readonly string[];
}

// ─── Marker printing (adopted M1, production port of M03-I-0) ───────────────

/** FNV-1a over the authored text; only makes the marker namespace compile-specific. */
function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

/**
 * The marker namespace for one source file. Namespace is extended while it
 * occurs in the authored text, so an author comment can never collide with a
 * synthetic marker (I-0 rule; regression-tested by the prototype).
 */
export function markerNamespaceFor(sourceFile: ts.SourceFile): string {
  let namespace = `${MARKER_PREFIX}${hashText(sourceFile.text)}_`;
  while (sourceFile.text.includes(namespace)) namespace += 'x';
  return namespace;
}

/** One pass over the printed text; anything that is not a namespace marker is untouched. */
export function scanLoweringMarkers(
  markedText: string,
  namespace: string,
  expectedIds: ReadonlySet<number>,
): MarkerScan {
  const diagnostics: string[] = [];
  const occurrences: MarkerOccurrence[] = [];
  const escaped = namespace.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`/\\*${escaped}([se])(\\d+)\\*/`, 'g');
  for (const match of markedText.matchAll(pattern)) {
    const start = match.index ?? 0;
    occurrences.push({
      kind: match[1] as 's' | 'e',
      id: Number(match[2]),
      start,
      end: start + match[0].length,
    });
  }
  const counts = new Map<string, number>();
  for (const occurrence of occurrences) {
    if (!expectedIds.has(occurrence.id)) {
      diagnostics.push(`unknown marker id ${occurrence.id} in the printed output`);
      continue;
    }
    const key = `${occurrence.kind}${occurrence.id}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const [key, count] of counts) {
    if (count > 1) diagnostics.push(`marker ${key} appears ${count} times (expected exactly once)`);
  }
  for (const id of expectedIds) {
    if (!counts.has(`s${id}`)) diagnostics.push(`start marker ${id} is missing`);
    if (!counts.has(`e${id}`)) diagnostics.push(`end marker ${id} is missing`);
  }
  const starts = new Set(
    occurrences.filter((occurrence) => occurrence.kind === 's').map((o) => o.id),
  );
  const ends = new Set(
    occurrences.filter((occurrence) => occurrence.kind === 'e').map((o) => o.id),
  );
  for (const id of starts) if (!ends.has(id)) diagnostics.push(`marker ${id} is unpaired (no end)`);
  for (const id of ends)
    if (!starts.has(id)) diagnostics.push(`marker ${id} is unpaired (no start)`);
  return { occurrences, diagnostics };
}

interface StrippedMap {
  readonly text: string;
  toStripped(markedOffset: number): number;
}

/** Remove marker ranges and build a prefix-sum index for O(log n) lookups. */
export function stripMarkers(
  markedText: string,
  ranges: ReadonlyArray<{ start: number; end: number }>,
): StrippedMap {
  const ordered = [...ranges].sort((left, right) => left.start - right.start);
  const removed: Array<{ start: number; end: number; removedBefore: number }> = [];
  let removedTotal = 0;
  for (const range of ordered) {
    removed.push({ start: range.start, end: range.end, removedBefore: removedTotal });
    removedTotal += range.end - range.start;
  }
  let text = '';
  let cursor = 0;
  for (const range of ordered) {
    text += markedText.slice(cursor, range.start);
    cursor = range.end;
  }
  text += markedText.slice(cursor);
  const toStripped = (markedOffset: number): number => {
    let low = 0;
    let high = removed.length - 1;
    let index = -1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (removed[middle]!.start < markedOffset) {
        index = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    if (index < 0) return markedOffset;
    const range = removed[index]!;
    const inside = Math.min(markedOffset, range.end) - range.start;
    return markedOffset - range.removedBefore - inside;
  };
  return { text, toStripped };
}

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
import { isValueIdentifier } from './expression-refusals.ts';
import type {
  LoweredAnchor,
  LoweredExpressionText,
  LowerExpressionTextOptions,
} from './expression-lowering.ts';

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

const namespaceCache = new WeakMap<
  ts.SourceFile,
  { readonly text: string; readonly namespace: string }
>();

/**
 * The marker namespace for one source file. Namespace is extended while it
 * occurs in the authored text, so an author comment can never collide with a
 * synthetic marker (I-0 rule; regression-tested by the prototype).
 */
export function markerNamespaceFor(sourceFile: ts.SourceFile): string {
  const cached = namespaceCache.get(sourceFile);
  if (cached?.text === sourceFile.text) return cached.namespace;
  let namespace = `${MARKER_PREFIX}${hashText(sourceFile.text)}_`;
  while (sourceFile.text.includes(namespace)) namespace += 'x';
  namespaceCache.set(sourceFile, { text: sourceFile.text, namespace });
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

/**
 * Exact fast path for simple, comment-free pure-JS expressions (`Identifier`,
 * `PropertyAccessExpression`, `ElementAccessExpression`, and primitive/keyword
 * literals). Constructs the exact byte-identical text and pre-order anchors the
 * marked-printer pipeline emits without `ts.transform` or synthetic comments.
 */
export function tryFastLowerExpressionText(
  sourceFile: ts.SourceFile,
  expression: ts.Node,
  options: LowerExpressionTextOptions,
): LoweredExpressionText | null {
  if (options.lifecycle !== undefined) return null;
  const source = sourceFile.text;
  const rootStart = expression.getStart(sourceFile);
  const rootEnd = expression.getEnd();
  for (let i = Math.max(expression.pos, 0); i < rootStart; i++) {
    if (source.charCodeAt(i) === 47) return null;
  }
  for (let i = rootStart; i < rootEnd; i++) {
    const code = source.charCodeAt(i);
    if (code === 10 || code === 13 || code === 0x2028 || code === 0x2029) return null;
  }
  let trail = rootEnd;
  while (trail < source.length) {
    const code = source.charCodeAt(trail);
    if (code === 32 || code === 9 || code === 11 || code === 12) {
      trail += 1;
    } else if (code >= 128 && code !== 0x2028 && code !== 0x2029 && /\s/.test(source[trail]!)) {
      trail += 1;
    } else {
      break;
    }
  }
  if (trail < source.length && source.charCodeAt(trail) === 47) return null;

  const anchors: LoweredAnchor[] = [];
  const pushLeaf = (
    raw: string,
    authoredStart: number,
    authoredEnd: number,
    depth: number,
    offset: number,
    kind: string,
    name?: string,
  ): string => {
    anchors.push({
      generatedStart: offset + 1,
      generatedEnd: offset + 1 + raw.length,
      authoredStart,
      authoredEnd,
      depth,
      kind,
      fromJsx: false,
      ...(name === undefined ? {} : { name }),
    });
    return ` ${raw} `;
  };
  const setTrimmed = (
    index: number,
    chunk: string,
    authoredStart: number,
    authoredEnd: number,
    depth: number,
    offset: number,
    kind: string,
  ): string => {
    let trimStart = 0;
    while (trimStart < chunk.length && chunk.charCodeAt(trimStart) === 32) trimStart += 1;
    let trimEnd = chunk.length;
    while (trimEnd > trimStart && chunk.charCodeAt(trimEnd - 1) === 32) trimEnd -= 1;
    anchors[index] = {
      generatedStart: offset + trimStart,
      generatedEnd: offset + trimEnd,
      authoredStart,
      authoredEnd,
      depth,
      kind,
      fromJsx: false,
    };
    return chunk;
  };
  const visit = (node: ts.Node, depth: number, offset: number): string | null => {
    if (node.pos < 0 || node.end < 0 || (node as { emitNode?: unknown }).emitNode !== undefined) {
      return null;
    }
    const authoredStart = node.getStart(sourceFile);
    const authoredEnd = node.getEnd();
    if (ts.isIdentifier(node)) {
      const text = node.text;
      if (
        text.length === 0 ||
        text === 'arguments' ||
        text === 'eval' ||
        authoredEnd - authoredStart !== text.length
      ) {
        return null;
      }
      if (options.rewriteIdentifier && isValueIdentifier(node) && options.rewriteIdentifier(node)) {
        return null;
      }
      return pushLeaf(text, authoredStart, authoredEnd, depth, offset, 'Identifier', text);
    }
    if (
      node.kind === ts.SyntaxKind.TrueKeyword ||
      node.kind === ts.SyntaxKind.FalseKeyword ||
      node.kind === ts.SyntaxKind.NullKeyword
    ) {
      return pushLeaf(
        source.slice(authoredStart, authoredEnd),
        authoredStart,
        authoredEnd,
        depth,
        offset,
        ts.SyntaxKind[node.kind],
      );
    }
    if (ts.isNumericLiteral(node) || ts.isStringLiteral(node)) {
      const raw = source.slice(authoredStart, authoredEnd);
      if (
        ts.isNumericLiteral(node) &&
        (raw.includes('_') ||
          (raw.length > 1 &&
            raw.charCodeAt(0) === 48 &&
            raw.charCodeAt(1) >= 48 &&
            raw.charCodeAt(1) <= 57))
      ) {
        return null;
      }
      return pushLeaf(raw, authoredStart, authoredEnd, depth, offset, ts.SyntaxKind[node.kind]);
    }
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name)) {
      if (source.slice(node.expression.end, node.name.getStart(sourceFile)).includes('/')) {
        return null;
      }
      const index = anchors.push(null!) - 1;
      const sep = node.questionDotToken !== undefined ? '?.' : '.';
      const left = visit(node.expression, depth + 1, offset + 1);
      if (left === null) return null;
      const right = visit(node.name, depth + 1, offset + 1 + left.length + sep.length);
      if (right === null) return null;
      return setTrimmed(
        index,
        ` ${left}${sep}${right} `,
        authoredStart,
        authoredEnd,
        depth,
        offset,
        'PropertyAccessExpression',
      );
    }
    if (ts.isElementAccessExpression(node) && node.questionDotToken === undefined) {
      if (
        source
          .slice(node.expression.end, node.argumentExpression.getStart(sourceFile))
          .includes('/') ||
        source.slice(node.argumentExpression.end, authoredEnd).includes('/')
      ) {
        return null;
      }
      const index = anchors.push(null!) - 1;
      const left = visit(node.expression, depth + 1, offset + 1);
      if (left === null) return null;
      const arg = visit(node.argumentExpression, depth + 1, offset + 1 + left.length + 1);
      if (arg === null) return null;
      return setTrimmed(
        index,
        ` ${left}[${arg}] `,
        authoredStart,
        authoredEnd,
        depth,
        offset,
        'ElementAccessExpression',
      );
    }
    return null;
  };

  const text = visit(expression, 0, 0);
  return text === null ? null : { text, anchors, replacedJsxSpans: [], diagnostics: [] };
}

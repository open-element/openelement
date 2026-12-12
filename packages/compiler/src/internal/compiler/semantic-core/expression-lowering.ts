/**
 * Lower expressions while retaining source positions for source maps.
 *
 *   1. transform the existing SourceFile (no reparse): every JSX node in the
 *      expression is replaced 1:1 by a caller-supplied recipe **reference**
 *      call at the same authored position (`setTextRange`);
 *   2. attach a namespaced synthetic comment around every expression/JSX node
 *      so the public printer can report one **anchor** (node start) per node;
 *   3. print once with `ts.createPrinter().printNode(EmitHint.Expression)`;
 *   4. index the markers in one pass, strip them through prefix sums + binary
 *      search, trim at anchor boundaries, and resolve generated offsets;
 *   5. restore the temporarily-attached synthetic comments and dispose the
 *      `TransformationResult` in a `finally` — no transformed tree survives the
 *      call.
 *
 * Boundaries: `type-erasure.ts` strips admitted TypeScript syntax inside the
 * same transform (failing closed outside it), JSX replacement uses the
 * caller-supplied `RecipeReference`, and diagnostics reuse `ScopeDiagnostic` /
 * `SourceSpan`.
 */

import ts from 'typescript';
import type { ScopeDiagnostic, SourceSpan } from './scope-resolution.ts';
import {
  collectContextRefusals,
  isJsxNode,
  isValueIdentifier,
  refusal,
  sourceSpan,
} from './expression-refusals.ts';
export { isJsxNode } from './expression-refusals.ts';
import { unwrapExpression } from './scope-resolution-contract.ts';
import type { EmissionSegment } from './source-map.ts';
import { collectErasureBoundaryRefusals, eraseTypeScriptSyntax } from './type-erasure.ts';
import {
  markerNamespaceFor,
  scanLoweringMarkers,
  stripMarkers,
  tryFastLowerExpressionText,
  type MarkerOccurrence,
} from './expression-lowering-markers.ts';

// The marker text protocol moved to `expression-lowering-markers.ts`; re-export
// the surface the entry exposed so internal consumers keep the same specifier.
export {
  markerNamespaceFor,
  scanLoweringMarkers,
  type MarkerOccurrence,
  type MarkerScan,
} from './expression-lowering-markers.ts';

/** Bump when the marker/print/erasure pipeline changes; recorded in the registry. */
export const EXPRESSION_LOWERING_TRANSFORM_VERSION = 'alpha16a-m03-i3.2';

/** A recipe reference supplied by the caller: `callee("id")` replaces the JSX. */
export interface RecipeReference {
  /** A valid JavaScript identifier (validated; the caller owns the naming). */
  readonly callee: string;
  /** Recipe identity (M02 `IrRecipe.id`), emitted as the string argument. */
  readonly id: string;
}

/** One mapped node: generated start/end and authored start/end. */
export interface LoweredAnchor {
  readonly generatedStart: number;
  readonly generatedEnd: number;
  readonly authoredStart: number;
  readonly authoredEnd: number;
  /** AST depth from the printed expression root (0 = root). */
  readonly depth: number;
  readonly kind: string;
  /** True when this anchor is a JSX node replaced by a recipe reference. */
  readonly fromJsx: boolean;
  /** Authored identifier text, when this anchor is an identifier. */
  readonly name?: string;
}

/** A half-open authored range of one replaced JSX node. */
export interface ReplacedJsxSpan {
  readonly start: number;
  readonly end: number;
}

export interface LowerExpressionTextOptions {
  /**
   * Supplies the recipe reference for a JSX node in the expression. Returning
   * `undefined` refuses the expression (fail closed): the caller must not ship a
   * lowered text whose JSX has no recipe identity.
   */
  readonly recipeReference: (jsx: ts.Node) => RecipeReference | undefined;
  readonly asyncEventRoot?: ts.FunctionLikeDeclaration | undefined;
  /**
   * A18-06 / #1820: rewrites one VALUE-position identifier into another
   * expression while keeping the authored range. The expression registry uses
   * it to lower a destructured props member (`function C({ a })`) to the named
   * props record read (`props.a`) instead of a body-scope local, so the read
   * keeps the per-read getter semantics. Returning `undefined` leaves the
   * identifier untouched (every module without a destructured props parameter
   * keeps byte-identical lowering).
   */
  readonly rewriteIdentifier?: (identifier: ts.Identifier) => ts.Expression | undefined;
  /**
   * Internal test seam: observes the `TransformationResult` lifecycle. The
   * production registry never passes it. `created`/`disposed` are called exactly
   * once per transform when the pipeline reached the transform at all.
   */
  readonly lifecycle?: LoweringLifecycle;
}

/** Internal test seam for the transform/dispose contract. */
export interface LoweringLifecycle {
  readonly created?: () => void;
  readonly disposed?: () => void;
}

/** The lowered text plus everything the registry needs to build its record. */
export interface LoweredExpressionText {
  /** Marker-free, JSX-free printed JavaScript (A3 completes TS-only erasure). */
  readonly text: string;
  readonly anchors: readonly LoweredAnchor[];
  /** Authored ranges of the JSX nodes that were replaced by recipe references. */
  readonly replacedJsxSpans: readonly ReplacedJsxSpan[];
  readonly diagnostics: readonly ScopeDiagnostic[];
}

// ─── Spans / diagnostics ────────────────────────────────────────────────────

// ─── JSX → recipe reference replacement (1:1, same authored position) ──────

interface ReplacementResult {
  readonly root: ts.Node;
  readonly replaced: ReadonlySet<ts.Node>;
  readonly spans: ReplacedJsxSpan[];
  readonly diagnostics: readonly ScopeDiagnostic[];
  readonly dispose: () => void;
}

const JAVASCRIPT_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** Follow a binding through transparent wrappers and nested assignment patterns.
 * A member access ends the walk: writing obj.value never rebinds obj. */
function isBindingWrite(identifier: ts.Identifier): boolean {
  let throughAggregate = false;
  for (let child: ts.Node = identifier; child.parent; child = child.parent) {
    const parent = child.parent;
    if (ts.isBinaryExpression(parent)) {
      const operator = parent.operatorToken.kind;
      return (
        parent.left === child &&
        operator >= ts.SyntaxKind.FirstAssignment &&
        operator <= ts.SyntaxKind.LastAssignment
      );
    }
    // Deleting a temporary object or array only reads its contents.
    if (ts.isDeleteExpression(parent)) return !throughAggregate;
    if (ts.isPostfixUnaryExpression(parent)) return true;
    if (ts.isPrefixUnaryExpression(parent)) {
      return (
        parent.operator === ts.SyntaxKind.PlusPlusToken ||
        parent.operator === ts.SyntaxKind.MinusMinusToken
      );
    }
    if (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) {
      return parent.initializer === child;
    }
    if (ts.isShorthandPropertyAssignment(parent)) {
      if (parent.name !== child) return false;
      if (parent.objectAssignmentInitializer !== undefined) return true;
      continue;
    }
    if (ts.isObjectLiteralExpression(parent) || ts.isArrayLiteralExpression(parent)) {
      throughAggregate = true;
      continue;
    }
    if (
      ts.isPropertyAssignment(parent) ||
      ts.isSpreadElement(parent) ||
      ts.isSpreadAssignment(parent) ||
      ts.isExpressionWithTypeArguments(parent) ||
      unwrapExpression(parent) !== parent
    ) {
      continue;
    }
    return false;
  }
  return false;
}

function replaceJsxReferences(
  sourceFile: ts.SourceFile,
  root: ts.Node,
  options: LowerExpressionTextOptions,
): ReplacementResult {
  const replaced = new Set<ts.Node>();
  const spans: ReplacedJsxSpan[] = [];
  const diagnostics: ScopeDiagnostic[] = [];
  const transformer: ts.TransformerFactory<ts.Node> = (context) => {
    const visit = (node: ts.Node): ts.Node => {
      if (isJsxNode(node)) {
        const reference = options.recipeReference(node);
        if (reference === undefined) {
          diagnostics.push(
            refusal(
              sourceFile,
              node,
              'OEIR_RECIPE_REFERENCE_MISSING',
              'the JSX node has no recipe reference: the caller must create the recipe in the same walk',
            ),
          );
          return node;
        }
        if (!JAVASCRIPT_IDENTIFIER.test(reference.callee)) {
          diagnostics.push(
            refusal(
              sourceFile,
              node,
              'OEIR_RECIPE_CALLEE_INVALID',
              `recipe reference callee '${reference.callee}' is not a valid JavaScript identifier`,
            ),
          );
          return node;
        }
        spans.push({ start: node.getStart(sourceFile), end: node.getEnd() });
        const call = ts.factory.createCallExpression(
          ts.factory.createIdentifier(reference.callee),
          undefined,
          [ts.factory.createStringLiteral(reference.id)],
        );
        // The replacement keeps the authored range: provenance points at the
        // JSX node, never at an "authored offset + delta" inside the call.
        const positioned = ts.setTextRange(call, node);
        replaced.add(positioned);
        return positioned;
      }
      // A shorthand is both a key and a read. Only expand the read, leaving
      // shadowed locals and the authored key intact.
      if (options.rewriteIdentifier && ts.isShorthandPropertyAssignment(node)) {
        const value = ts.visitNode(node.name, visit, ts.isExpression);
        if (value === node.name) {
          return ts.factory.updateShorthandPropertyAssignment(
            node,
            node.name,
            ts.visitNode(node.objectAssignmentInitializer, visit, ts.isExpression),
          );
        }
        // Keep leading trivia on the key only.
        ts.setTextRange(value, { pos: node.name.getStart(sourceFile), end: node.name.end });
        // A literal __proto__: value sets the prototype instead of defining a property.
        const key =
          node.name.text === '__proto__'
            ? ts.factory.createComputedPropertyName(
                ts.setTextRange(ts.factory.createStringLiteral(node.name.text), node.name),
              )
            : node.name;
        return ts.setTextRange(ts.factory.createPropertyAssignment(key, value), node);
      }
      // A18-06 / #1820: a resolved destructured-props read becomes the named
      // record read. The replacement keeps the authored range, so provenance,
      // anchors and source maps still point at the authored identifier.
      if (
        options.rewriteIdentifier !== undefined &&
        ts.isIdentifier(node) &&
        isValueIdentifier(node)
      ) {
        const rewritten = options.rewriteIdentifier(node);
        if (rewritten !== undefined) {
          if (isBindingWrite(node)) {
            diagnostics.push(
              refusal(
                sourceFile,
                node,
                'OEIR_EXPRESSION_INVALID',
                `cannot write to the live destructured prop '${node.text}'. Copy its value to a local variable before reassigning it.`,
              ),
            );
            return node;
          }
          return ts.setTextRange(rewritten, node);
        }
      }
      // Erasure runs in the same traversal/print as the JSX substitution, so
      // one transform + one printer pass covers both (M03-B Route 3).
      const erased = eraseTypeScriptSyntax(node, visit);
      if (erased !== undefined) return erased;
      return ts.visitEachChild(node, visit, context);
    };
    return (node) => ts.visitNode(node, visit) as ts.Node;
  };
  const result = ts.transform(root, [transformer]);
  options.lifecycle?.created?.();
  return {
    root: result.transformed[0] ?? root,
    replaced,
    spans,
    diagnostics,
    dispose: () => {
      try {
        result.dispose();
      } finally {
        options.lifecycle?.disposed?.();
      }
    },
  };
}

interface MarkedTarget {
  readonly node: ts.Node;
  readonly id: number;
  readonly depth: number;
  readonly fromJsx: boolean;
}

/** `true` when the printed node has an authored position to map back to. */
function hasRealPosition(node: ts.Node): boolean {
  return node.pos >= 0 && node.end >= 0;
}

interface MarkedTree {
  readonly root: ts.Node;
  readonly marked: readonly MarkedTarget[];
}

interface SyntheticCommentSnapshot {
  readonly restore: () => void;
}

/**
 * Capture the synthetic-comment state of every node in the expression before the
 * transform runs. The transform and `TransformationResult.dispose()` clear the
 * emit-node state of authored nodes, so pre-existing synthetic metadata is
 * reinstated from this snapshot after disposal.
 */
function snapshotSyntheticComments(root: ts.Node): SyntheticCommentSnapshot {
  const saved: Array<{
    node: ts.Node;
    leading: ReturnType<typeof ts.getSyntheticLeadingComments>;
    trailing: ReturnType<typeof ts.getSyntheticTrailingComments>;
  }> = [];
  const visit = (node: ts.Node): void => {
    const leading = ts.getSyntheticLeadingComments(node);
    const trailing = ts.getSyntheticTrailingComments(node);
    if (leading !== undefined || trailing !== undefined) saved.push({ node, leading, trailing });
    ts.forEachChild(node, visit);
  };
  visit(root);
  return {
    restore: () => {
      for (const entry of saved) {
        ts.setSyntheticLeadingComments(entry.node, entry.leading);
        ts.setSyntheticTrailingComments(entry.node, entry.trailing);
      }
    },
  };
}

/**
 * Attach synthetic markers to one node start per expression/JSX node. The
 * authored AST may be touched here (identity transforms keep authored nodes),
 * so the caller MUST call `restore()`; it reinstates the exact previous
 * synthetic-comment state and is safe when the printer throws.
 */
function markAnchorTargets(
  root: ts.Node,
  replaced: ReadonlySet<ts.Node>,
  namespace: string,
): MarkedTree {
  const marked: MarkedTarget[] = [];
  let nextId = 0;
  const visit = (node: ts.Node, depth: number): void => {
    if (hasRealPosition(node) && (ts.isExpression(node) || isJsxNode(node))) {
      const id = nextId++;
      marked.push({ node, id, depth, fromJsx: replaced.has(node) });
      ts.addSyntheticLeadingComment(
        node,
        ts.SyntaxKind.MultiLineCommentTrivia,
        `${namespace}s${id}`,
        false,
      );
      ts.addSyntheticTrailingComment(
        node,
        ts.SyntaxKind.MultiLineCommentTrivia,
        `${namespace}e${id}`,
        false,
      );
    }
    ts.forEachChild(node, (child) => visit(child, depth + 1));
  };
  visit(root, 0);
  return { root, marked };
}

interface PrintedWithAnchors {
  readonly text: string;
  readonly anchors: LoweredAnchor[];
  readonly diagnostics: ScopeDiagnostic[];
}

const sharedPrinter = ts.createPrinter();

/** Print the marked tree once and resolve every marker anchor. */
function printWithAnchors(
  sourceFile: ts.SourceFile,
  markedTree: MarkedTree,
  expressionSpan: SourceSpan,
  namespace: string,
): PrintedWithAnchors {
  {
    const hint = ts.isStatement(markedTree.root) ? ts.EmitHint.Unspecified : ts.EmitHint.Expression;
    const markedText = sharedPrinter.printNode(hint, markedTree.root, sourceFile);
    const expected = new Set(markedTree.marked.map((entry) => entry.id));
    const scan = scanLoweringMarkers(markedText, namespace, expected);
    if (scan.diagnostics.length > 0) {
      return {
        text: markedText,
        anchors: [],
        diagnostics: [
          {
            severity: 'error',
            code: 'OEIR_LOWERING_MARKER',
            message: `internal lowering marker failure: ${scan.diagnostics.join('; ')}`,
            span: expressionSpan,
            origin: 'source',
          },
        ],
      };
    }
    const starts = new Map<number, MarkerOccurrence>();
    const ends = new Map<number, MarkerOccurrence>();
    for (const occurrence of scan.occurrences) {
      (occurrence.kind === 's' ? starts : ends).set(occurrence.id, occurrence);
    }
    const stripped = stripMarkers(
      markedText,
      scan.occurrences.map((occurrence) => ({ start: occurrence.start, end: occurrence.end })),
    );
    const anchors: LoweredAnchor[] = [];
    for (const entry of markedTree.marked) {
      const startMarker = starts.get(entry.id);
      const endMarker = ends.get(entry.id);
      if (startMarker === undefined || endMarker === undefined) continue;
      let generatedStart = stripped.toStripped(startMarker.end);
      let generatedEnd = stripped.toStripped(endMarker.start);
      while (generatedStart < generatedEnd && /\s/.test(stripped.text[generatedStart] ?? '')) {
        generatedStart += 1;
      }
      while (generatedEnd > generatedStart && /\s/.test(stripped.text[generatedEnd - 1] ?? '')) {
        generatedEnd -= 1;
      }
      anchors.push({
        generatedStart,
        generatedEnd,
        authoredStart: entry.node.getStart(sourceFile),
        authoredEnd: entry.node.getEnd(),
        depth: entry.depth,
        kind: ts.SyntaxKind[entry.node.kind],
        fromJsx: entry.fromJsx,
        ...(ts.isIdentifier(entry.node) ? { name: entry.node.text } : {}),
      });
    }
    return { text: stripped.text, anchors, diagnostics: [] };
  }
}

/** Authored line/column for an offset (1-based line, 0-based column). */
function authoredPosition(
  sourceFile: ts.SourceFile,
  offset: number,
): { line: number; column: number } {
  const position = sourceFile.getLineAndCharacterOfPosition(
    Math.min(Math.max(offset, 0), sourceFile.text.length),
  );
  return { line: position.line + 1, column: position.character };
}

/**
 * Merge anchors into source-map segments (deepest node wins at one generated
 * position — M03-I-0 rule 3) in the existing `EmissionSegment` convention.
 */
export function anchorsToSegments(
  anchors: readonly LoweredAnchor[],
  loweredText: string,
  sourceFile: ts.SourceFile,
): EmissionSegment[] {
  const byOffset = new Map<number, LoweredAnchor>();
  for (const anchor of anchors) {
    const offset = Math.min(Math.max(anchor.generatedStart, 0), loweredText.length);
    const existing = byOffset.get(offset);
    if (existing === undefined || anchor.depth > existing.depth) byOffset.set(offset, anchor);
  }

  // A generated offset identifies one UTF-16 position. Walk line feeds once
  // in offset order, keeping each line feed on the line it terminates.
  let generatedLine = 1;
  let lineStart = 0;
  let nextLineFeed = loweredText.indexOf('\n');
  const segments: EmissionSegment[] = [];
  for (const [offset, anchor] of [...byOffset].sort(([left], [right]) => left - right)) {
    while (nextLineFeed !== -1 && nextLineFeed < offset) {
      generatedLine += 1;
      lineStart = nextLineFeed + 1;
      nextLineFeed = loweredText.indexOf('\n', lineStart);
    }
    const authored = authoredPosition(sourceFile, anchor.authoredStart);
    segments.push({
      generatedLine,
      generatedColumn: offset - lineStart,
      sourceLine: authored.line,
      sourceColumn: authored.column,
      ...(anchor.name === undefined ? {} : { name: anchor.name }),
    });
  }
  return segments;
}

// ─── Public entry ───────────────────────────────────────────────────────────

/**
 * Lower one authored expression to JavaScript text with JSX replaced by recipe
 * references, returning node-start anchors and the replaced JSX authored spans.
 *
 * Fail-closed: any refusal (needs erasure, context-sensitive construct, missing
 * recipe reference, marker failure) yields diagnostics and empty text/anchors;
 * the caller must not emit anything for it. The `TransformationResult` is always
 * disposed, and synthetic comment state is always restored.
 */
export function lowerExpressionText(
  sourceFile: ts.SourceFile,
  expression: ts.Node,
  options: LowerExpressionTextOptions,
): LoweredExpressionText {
  const fast = tryFastLowerExpressionText(sourceFile, expression, options);
  if (fast !== null) return fast;
  const diagnostics: ScopeDiagnostic[] = [];
  const expressionSpan = sourceSpan(sourceFile, expression);
  collectContextRefusals(sourceFile, expression, diagnostics, options.asyncEventRoot);
  collectErasureBoundaryRefusals(sourceFile, expression, diagnostics);
  if (diagnostics.length > 0) {
    return { text: '', anchors: [], replacedJsxSpans: [], diagnostics };
  }
  const comments = snapshotSyntheticComments(expression);
  const replacement = replaceJsxReferences(sourceFile, expression, options);
  let markedTree: MarkedTree | undefined;
  try {
    if (replacement.diagnostics.length > 0) {
      return {
        text: '',
        anchors: [],
        replacedJsxSpans: [],
        diagnostics: [...replacement.diagnostics],
      };
    }
    const namespace = markerNamespaceFor(sourceFile);
    markedTree = markAnchorTargets(replacement.root, replacement.replaced, namespace);
    const printed = printWithAnchors(sourceFile, markedTree, expressionSpan, namespace);
    return {
      text: printed.text,
      anchors: printed.anchors,
      replacedJsxSpans: replacement.spans,
      diagnostics: printed.diagnostics,
    };
  } finally {
    // Dispose first: TransformationResult.dispose() clears the emitNode state on
    // the transformed (possibly authored) nodes, so the pre-transform snapshot
    // must be reinstated after it, not before.
    replacement.dispose();
    comments.restore();
  }
}

/**
 * The M02 spike's expression slice: unwrapping, read collection, classification
 * and the authored-slice expression record.
 *
 * Split out of `build.ts` (Alpha18 wave 5) as a verbatim move.
 */

import ts from 'typescript';
import type { IrBindingKind, IrExpression, IrExpressionKind, IrRead } from './types.ts';
import { type BuildState, spanOf } from './build-state.ts';

/** Signals the spike understands as reactive sources. */
const REACTIVE_BINDINGS: ReadonlySet<IrBindingKind> = new Set(['signal', 'computed', 'prop']);

/** Unwrap parentheses and `as` casts without touching the authored source. */
export function unwrap(node: ts.Node): ts.Node {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

/** Literal-only expressions carry no reactive meaning. */
function isLiteralExpression(node: ts.Node): boolean {
  const value = unwrap(node);
  return (
    ts.isStringLiteral(value) ||
    ts.isNumericLiteral(value) ||
    ts.isNoSubstitutionTemplateLiteral(value) ||
    value.kind === ts.SyntaxKind.TrueKeyword ||
    value.kind === ts.SyntaxKind.FalseKeyword ||
    value.kind === ts.SyntaxKind.NullKeyword ||
    ts.isRegularExpressionLiteral(value)
  );
}

/** Collect identifiers the expression reads, resolved against the component scope. */
function collectReads(state: BuildState, node: ts.Node): IrRead[] {
  const reads = new Map<string, IrBindingKind>();
  const localDeclarations = new Set<string>();

  const visit = (current: ts.Node): void => {
    if (ts.isArrowFunction(current) || ts.isFunctionExpression(current)) {
      for (const parameter of current.parameters) {
        if (ts.isIdentifier(parameter.name)) localDeclarations.add(parameter.name.text);
      }
    }
    if (ts.isIdentifier(current)) {
      const parent = current.parent;
      const isPropertyName =
        (ts.isPropertyAccessExpression(parent) && parent.name === current) ||
        (ts.isPropertyAssignment(parent) && parent.name === current) ||
        (ts.isJsxAttribute(parent) && parent.name === current);
      if (!isPropertyName) {
        const name = current.text;
        if (!localDeclarations.has(name)) {
          const binding = state.scope.bindings.get(name);
          if (binding !== undefined) reads.set(name, binding);
          else if (state.propsParam === name) reads.set(name, 'prop');
        }
      }
    }
    ts.forEachChild(current, visit);
  };

  visit(unwrap(node));
  return [...reads.entries()].map(([name, binding]) => ({ name, binding }));
}

export function buildExpression(
  state: BuildState,
  node: ts.Node,
  kind: IrExpressionKind,
): IrExpression {
  const authored = unwrap(node);
  return {
    kind,
    source: state.source.slice(authored.getStart(state.sourceFile), authored.getEnd()),
    span: spanOf(state.sourceFile, state.file, authored),
    reads: collectReads(state, authored),
  };
}

/** Classify a dynamic JSX expression by what it actually reads. */
export function classifyDynamic(state: BuildState, node: ts.Node): IrExpressionKind {
  if (isLiteralExpression(node)) return 'literal';
  const reads = collectReads(state, node);
  if (reads.some((read) => REACTIVE_BINDINGS.has(read.binding))) return 'tracked';
  return 'local';
}

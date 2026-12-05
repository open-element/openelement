/**
 * The arm predicates of the ONE conditional-arm grammar the slot position and
 * the return positions share (Alpha19 close-out, item 12).
 *
 * A leaf of the semantic-core graph: `component-body-grammar.ts` (the return
 * positions) and `function-frontend-slots.ts` (the slot position) both import
 * it, so it imports neither — only the text-read predicate and the unwrapper.
 */

import ts from 'typescript';
import { isTextRead } from './component-text-grammar.ts';
import { unwrapExpression as unwrap } from './scope-resolution-contract.ts';

export function isAndExpression(node: ts.Node): boolean {
  return (
    ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
  );
}

/** The two nullish spellings an arm may be written with. */
export function isNullishArm(value: ts.Node): boolean {
  return (
    value.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(value) && value.text === 'undefined')
  );
}

/** The two boolean keyword spellings an arm may be written with. */
function isBooleanArm(value: ts.Node): boolean {
  return value.kind === ts.SyntaxKind.TrueKeyword || value.kind === ts.SyntaxKind.FalseKeyword;
}

/**
 * A19-01 / boolreq — a conditional whose every arm produces a SCALAR, so the
 * whole ternary is one ordinary expression in the escaped text channel.
 *
 * Every scalar spelling is admitted: a string or numeric literal, a text read,
 * the nullish spellings (`null`, `undefined`) and the boolean keywords
 * (`true`, `false`), plus a nested conditional that is itself all-scalar. Only
 * a STRUCTURAL (JSX) arm keeps the branch grammar; the branch grammar refuses
 * anything that is neither JSX nor nullish.
 */
export function isScalarArm(expression: ts.Expression): boolean {
  const value = unwrap(expression);
  if (ts.isConditionalExpression(value)) return isScalarValuedConditional(value);
  return (
    ts.isStringLiteralLike(value) ||
    ts.isNumericLiteral(value) ||
    isTextRead(value) ||
    isNullishArm(value) ||
    isBooleanArm(value)
  );
}

export function isScalarValuedConditional(node: ts.ConditionalExpression): boolean {
  return isScalarArm(node.whenTrue) && isScalarArm(node.whenFalse);
}

/**
 * The branch grammar's own EMPTY-arm spellings. `buildBranch` lowers each of
 * these to no node at all, so an empty branch keeps emitting two adjacent
 * markers; a mixed conditional must not turn one into a dynamic-text slot.
 */
export function isEmptyBranchArm(value: ts.Node): boolean {
  return isNullishArm(value) || value.kind === ts.SyntaxKind.FalseKeyword;
}

/** An arm the return grammar renders as dynamic text: a number, `true`, or a text read. */
export function isDynamicTextArm(value: ts.Node): boolean {
  return (
    isTextRead(value) || ts.isNumericLiteral(value) || value.kind === ts.SyntaxKind.TrueKeyword
  );
}

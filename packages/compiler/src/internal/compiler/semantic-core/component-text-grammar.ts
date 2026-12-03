import ts from 'typescript';
import { unwrapExpression } from './scope-resolution-contract.ts';

export function isTextRead(node: ts.Node): boolean {
  return (
    (ts.isIdentifier(node) && node.text !== 'undefined') ||
    ts.isPropertyAccessExpression(node) ||
    isCompoundText(node)
  );
}

/** Keep ordinary concatenation and interpolation in the escaped text channel. */
export function isCompoundText(node: ts.Node): boolean {
  if (ts.isTemplateExpression(node)) {
    return node.templateSpans.every(({ expression }) => isTextOperand(expression));
  }
  return (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken &&
    isTextOperand(node.left) &&
    isTextOperand(node.right)
  );
}

function isTextOperand(expression: ts.Expression): boolean {
  const value = unwrapExpression(expression);
  return ts.isStringLiteralLike(value) || ts.isNumericLiteral(value) || isTextRead(value);
}

/**
 * The context-sensitivity refusal matrix and its identifier helper.
 *
 * Split from `expression-lowering.ts` (which is at its served size) so the
 * lowering pipeline and the refusal vocabulary stay separately reviewable. The
 * matrix is the M03-B §6 boundary: `this`/`super`, `new.target`, `await`,
 * generators, `arguments` and `eval` are refused at the authored site with the
 * same scope-diagnostic shape every other A1/A2 failure uses.
 */

import ts from 'typescript';
import { isComponentTag } from './attribute-classification.ts';
import type { ScopeDiagnostic } from './scope-resolution.ts';
import {
  CONTEXT_REFUSAL_FACTS,
  isNewTarget,
  sourceSpan,
  unwrapExpression,
} from './scope-resolution-contract.ts';

/** `true` for the JSX nodes M03 replaces with recipe references. */
export function isJsxNode(node: ts.Node): boolean {
  return ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node);
}

export { sourceSpan };

export function refusal(
  sourceFile: ts.SourceFile,
  node: ts.Node,
  code: string,
  message: string,
): ScopeDiagnostic {
  return { severity: 'error', code, message, span: sourceSpan(sourceFile, node), origin: 'source' };
}

// ─── Fail-closed refusal facts (context matrix + erasure boundary) ──────────

/** Whether `node` is an identifier occurrence evaluated as a value. */
export function isValueIdentifier(node: ts.Identifier): boolean {
  const parent = node.parent as ts.Node | undefined;
  if (parent === undefined) return true;
  if (ts.isPropertyAccessExpression(parent)) return parent.expression === node;
  if (ts.isQualifiedName(parent)) return false;
  if (ts.isPropertyAssignment(parent)) return parent.name !== node;
  // Only the initializer reads a value, including in `{ key: local = fallback }`.
  if (
    ts.isBindingElement(parent) ||
    ts.isVariableDeclaration(parent) ||
    ts.isParameter(parent) ||
    ts.isPropertyDeclaration(parent)
  ) {
    return parent.initializer === node;
  }
  if (
    ts.isFunctionDeclaration(parent) ||
    ts.isFunctionExpression(parent) ||
    ts.isClassDeclaration(parent) ||
    ts.isClassExpression(parent) ||
    ts.isMethodDeclaration(parent) ||
    ts.isGetAccessorDeclaration(parent) ||
    ts.isSetAccessorDeclaration(parent)
  ) {
    return false;
  }
  if (
    ts.isImportClause(parent) ||
    ts.isImportSpecifier(parent) ||
    ts.isNamespaceImport(parent) ||
    ts.isImportEqualsDeclaration(parent) ||
    ts.isExportSpecifier(parent) ||
    ts.isNamespaceExport(parent)
  ) {
    return false;
  }
  if (ts.isLabeledStatement(parent)) return false;
  if (ts.isBreakStatement(parent) || ts.isContinueStatement(parent)) return false;
  if (ts.isJsxAttribute(parent) || ts.isJsxNamespacedName(parent) || ts.isMetaProperty(parent)) {
    return false;
  }
  // A component tag references a binding. An intrinsic tag is literal.
  if (
    ts.isJsxOpeningElement(parent) ||
    ts.isJsxSelfClosingElement(parent) ||
    ts.isJsxClosingElement(parent)
  ) {
    return parent.tagName === node && isComponentTag(node.text);
  }
  return true;
}

/** Follow a binding through transparent wrappers and nested assignment patterns.
 * A member access ends the walk: writing obj.value never rebinds obj. */
export function isBindingWrite(
  target:
    | ts.Identifier
    | ts.BinaryExpression
    | ts.PropertyAccessExpression
    | ts.ElementAccessExpression,
): boolean {
  let throughAggregate = false;
  for (let child: ts.Node = target; child.parent; child = child.parent) {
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

/** Restrict deferred capabilities to the listener body, excluding nested functions. */
export function inEventBody(
  node: ts.Node,
  eventRoot: ts.FunctionLikeDeclaration | undefined,
): boolean {
  if (eventRoot === undefined) return false;
  for (let parent: ts.Node | undefined = node; parent !== undefined; parent = parent.parent) {
    if (parent === eventRoot.body) return true;
    if (ts.isFunctionLike(parent)) return false;
  }
  return false;
}

/** Collect the M03-B §6 context-sensitive constructs (JSX interiors excluded). */
export function collectContextRefusals(
  sourceFile: ts.SourceFile,
  root: ts.Node,
  diagnostics: ScopeDiagnostic[],
  asyncEventRoot?: ts.FunctionLikeDeclaration,
): void {
  const visit = (node: ts.Node): void => {
    // JSX subtrees are recipe interiors (separate expressions owned by the
    // recipe walk), not part of the lowered expression's own evaluation.
    if (isJsxNode(node)) return;
    if (node.kind === ts.SyntaxKind.ThisKeyword) {
      diagnostics.push(
        refusal(
          sourceFile,
          node,
          CONTEXT_REFUSAL_FACTS.thisRead.code,
          CONTEXT_REFUSAL_FACTS.thisRead.message,
        ),
      );
      return;
    }
    if (node.kind === ts.SyntaxKind.SuperKeyword) {
      diagnostics.push(
        refusal(
          sourceFile,
          node,
          CONTEXT_REFUSAL_FACTS.superRead.code,
          '`super` is not part of the model',
        ),
      );
      return;
    }
    if (isNewTarget(node)) {
      diagnostics.push(
        refusal(
          sourceFile,
          node,
          CONTEXT_REFUSAL_FACTS.newTarget.code,
          CONTEXT_REFUSAL_FACTS.newTarget.message,
        ),
      );
      return;
    }
    if (ts.isAwaitExpression(node) && !inEventBody(node, asyncEventRoot)) {
      diagnostics.push(
        refusal(
          sourceFile,
          node,
          'OEIR_AWAIT_OUTSIDE_ASYNC',
          '`await` requires an async server component or a statically bound async event handler',
        ),
      );
      return;
    }
    if (ts.isYieldExpression(node)) {
      diagnostics.push(
        refusal(
          sourceFile,
          node,
          'OEIR_UNSUPPORTED_GENERATOR',
          'generators are not part of the function-component model',
        ),
      );
      return;
    }
    if (ts.isIdentifier(node) && node.text === 'arguments' && isValueIdentifier(node)) {
      diagnostics.push(
        refusal(
          sourceFile,
          node,
          CONTEXT_REFUSAL_FACTS.argumentsRead.code,
          CONTEXT_REFUSAL_FACTS.argumentsRead.message,
        ),
      );
      return;
    }
    if (ts.isIdentifier(node) && node.text === 'eval' && isValueIdentifier(node)) {
      diagnostics.push(
        refusal(
          sourceFile,
          node,
          CONTEXT_REFUSAL_FACTS.dynamicScope.code,
          CONTEXT_REFUSAL_FACTS.dynamicScope.message,
        ),
      );
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
}

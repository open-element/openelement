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
import type { ScopeDiagnostic } from './scope-resolution.ts';
import { sourceSpan } from './scope-resolution-contract.ts';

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
  if (ts.isShorthandPropertyAssignment(parent)) return parent.name === node;
  if (ts.isBindingElement(parent)) return false;
  // A declaration's NAME is not a value read, but its INITIALIZER expression
  // is: `const x = a`, `f(a = 1, …)` and a property initializer all evaluate
  // the identifier. (Treating the whole declaration kind as non-value hid a
  // resource's initializer from the props-member rewrite and from the
  // `arguments`/`eval` refusals.)
  if (ts.isVariableDeclaration(parent) || ts.isParameter(parent)) {
    return parent.initializer === node;
  }
  if (ts.isPropertyDeclaration(parent) || ts.isPropertyAssignment(parent)) {
    return parent.initializer === node;
  }
  if (
    ts.isFunctionDeclaration(parent) ||
    ts.isFunctionExpression(parent) ||
    ts.isClassDeclaration(parent) ||
    ts.isClassExpression(parent) ||
    ts.isMethodDeclaration(parent) ||
    ts.isPropertyDeclaration(parent) ||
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
  return true;
}

/** An await is deferred only inside the proven listener's async body. */
function inAsyncEventBody(
  node: ts.AwaitExpression,
  eventRoot: ts.ArrowFunction | ts.FunctionExpression | undefined,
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
  asyncEventRoot?: ts.ArrowFunction | ts.FunctionExpression,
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
          'OEIR_UNSUPPORTED_THIS',
          'a function component has no `this`; use the props parameter',
        ),
      );
      return;
    }
    if (node.kind === ts.SyntaxKind.SuperKeyword) {
      diagnostics.push(
        refusal(sourceFile, node, 'OEIR_UNSUPPORTED_SUPER', '`super` is not part of the model'),
      );
      return;
    }
    if (
      ts.isMetaProperty(node) &&
      node.keywordToken === ts.SyntaxKind.NewKeyword &&
      node.name.text === 'target'
    ) {
      diagnostics.push(
        refusal(
          sourceFile,
          node,
          'OEIR_UNSUPPORTED_NEW_TARGET',
          '`new.target` is not part of the function-component model',
        ),
      );
      return;
    }
    if (ts.isAwaitExpression(node) && !inAsyncEventBody(node, asyncEventRoot)) {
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
          'OEIR_UNSUPPORTED_ARGUMENTS',
          '`arguments` is not part of the function-component model',
        ),
      );
      return;
    }
    if (ts.isIdentifier(node) && node.text === 'eval' && isValueIdentifier(node)) {
      diagnostics.push(
        refusal(
          sourceFile,
          node,
          'OEIR_DYNAMIC_SCOPE',
          'eval introduces dynamic scope; forbidden by the static resolution model',
        ),
      );
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
}

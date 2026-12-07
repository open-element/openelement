import ts from 'typescript';
import { CODES, unwrap } from './component-body-grammar.ts';
import { isValueIdentifier } from './expression-refusals.ts';
import type { FunctionFrontendBuilder } from './function-frontend-builder.ts';
import { isLifecycleIntrinsicSpecifier } from './function-frontend-support.ts';
import type { FunctionExpressionRef, FunctionModelBranchLocal } from './function-model.ts';
import { REACTIVE_KINDS } from './scope-resolution-contract.ts';

export function isAssignment(node: ts.Node): node is ts.BinaryExpression {
  return (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
    node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
  );
}

export function isUpdate(
  node: ts.Node,
): node is ts.PrefixUnaryExpression | ts.PostfixUnaryExpression {
  return (
    (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
    (node.operator === ts.SyntaxKind.PlusPlusToken ||
      node.operator === ts.SyntaxKind.MinusMinusToken)
  );
}

function isValueRead(node: ts.Identifier): boolean {
  return (
    isValueIdentifier(node) ||
    (ts.isBindingElement(node.parent) && node.parent.initializer === node)
  );
}

/** Admit a mutable local only while creating a single selected arm's snapshot. */
export function buildMutableGuardLocal(
  host: FunctionFrontendBuilder,
  statement: ts.VariableStatement,
  assignments: readonly ts.ExpressionStatement[],
  block: ts.Block,
): FunctionModelBranchLocal | null {
  const declarations = statement.declarationList.declarations;
  const declaration = declarations[0]!;
  if (declarations.length !== 1 || !ts.isIdentifier(declaration.name)) {
    host.fail(statement, CODES.statement, 'a guarded mutable local needs one plain identifier');
    return null;
  }
  const binding = host.resolved.resolveIdentifier(declaration.name);
  if (binding === undefined) return null;
  const id = binding.id;
  const writes: ts.BinaryExpression[] = [];
  for (const assignment of assignments) {
    const value = unwrap(assignment.expression);
    if (
      !isAssignment(value) ||
      !ts.isIdentifier(value.left) ||
      host.resolved.resolveIdentifier(value.left)?.id !== id
    ) {
      host.fail(assignment, CODES.statement, 'the assignment must write the preceding guarded let');
      return null;
    }
    writes.push(value);
  }

  // Look through JSX and callbacks too. Generated slots and handlers can outlive
  // the arm's setup; only ordinary reads of the finished value may reach them.
  function escapedWriteOrCapture(node: ts.Node, deferred = false): ts.Node | undefined {
    const forbidden =
      deferred ||
      ts.isFunctionLike(node) ||
      ts.isClassLike(node) ||
      (isAssignment(node) ? !writes.includes(node) : isUpdate(node));
    if (
      forbidden &&
      ts.isIdentifier(node) &&
      node.text === id.name &&
      isValueRead(node) &&
      host.resolved.resolveIdentifier(node)?.id === id
    ) {
      return node;
    }
    return ts.forEachChild(node, (child) =>
      ts.isPartOfTypeNode(child) ? undefined : escapedWriteOrCapture(child, forbidden),
    );
  }
  const escape = escapedWriteOrCapture(block);
  if (escape !== undefined) {
    host.fail(
      escape,
      CODES.statement,
      'a guarded mutable local cannot be captured or written outside its assignments',
    );
    return null;
  }

  function isSnapshotInput(node: ts.Node): boolean {
    // A direct assignment cannot hide another write in its operand or run a
    // component intrinsic. Changing reactive inputs would require rebuilding
    // an already-selected arm, whose snapshot and DOM ownership are retained.
    // Other component locals may conceal a reactive read through an alias.
    const start = node.getStart(host.sourceFile);
    const invalid = (child: ts.Node): ts.Node | undefined => {
      if (isAssignment(child) || isUpdate(child)) return child;
      if (ts.isIdentifier(child) && isValueRead(child)) {
        const resolved = host.resolved.resolveIdentifier(child);
        if (
          resolved !== undefined &&
          (REACTIVE_KINDS.has(resolved.value) ||
            (resolved.origin.form === 'local' &&
              resolved.id !== id &&
              resolved.declarationSpan.start < start) ||
            (resolved.origin.form === 'import' &&
              isLifecycleIntrinsicSpecifier(resolved.origin.specifier)))
        )
          return child;
      }
      return ts.forEachChild(child, (part) =>
        ts.isPartOfTypeNode(part) ? undefined : invalid(part),
      );
    };
    const problem = invalid(node);
    if (problem === undefined) return true;
    host.fail(
      problem,
      CODES.statement,
      'a guarded mutable local requires snapshot inputs without reactive reads, outer locals, component intrinsics or nested writes',
    );
    return false;
  }

  if (declaration.initializer !== undefined && !isSnapshotInput(declaration.initializer))
    return null;
  const resource = host.buildDeclaration(declaration);
  if (resource === null) return null;
  if (resource.kind !== 'local' || resource.recipeId !== null || resource.expression === null) {
    host.fail(
      declaration,
      CODES.statement,
      'a guarded local must be a plain value; component resources belong in setup before the first guard',
    );
    return null;
  }
  const updates: FunctionExpressionRef[] = [];
  for (const write of writes) {
    if (!isSnapshotInput(write.right)) return null;
    const update = host.expression(write, 'setup');
    if (update === null) return null;
    updates.push(update);
  }
  return {
    binding: id,
    initializer: resource.expression,
    assignments: updates,
    span: resource.span,
  };
}

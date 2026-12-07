import ts from 'typescript';
import { CODES, unwrap } from './component-body-grammar.ts';
import { isValueIdentifier } from './expression-refusals.ts';
import type { FunctionFrontendBuilder } from './function-frontend-builder.ts';
import type { FunctionModelResource } from './function-model.ts';
import { isAssignment, isUpdate } from './mutable-guard-local.ts';

function firstUnsupportedExpression(node: ts.Node): ts.Node | undefined {
  if (
    isAssignment(node) ||
    isUpdate(node) ||
    ts.isJsxElement(node) ||
    ts.isJsxSelfClosingElement(node) ||
    ts.isJsxFragment(node)
  ) {
    return node;
  }
  return ts.forEachChild(node, firstUnsupportedExpression);
}

/** Check the lexical write boundary of ordinary non-returning setup conditions. */
export class SetupConditionBindings {
  readonly #host: FunctionFrontendBuilder;
  readonly #setupAssignments = new Set<ts.BinaryExpression>();
  readonly #mutableStarts = new Set<number>();

  constructor(host: FunctionFrontendBuilder) {
    this.#host = host;
  }

  admit(statement: ts.IfStatement, resources: readonly FunctionModelResource[]): boolean {
    const visit = (node: ts.Statement): boolean => {
      if (ts.isBlock(node)) return node.statements.every(visit);
      if (ts.isIfStatement(node)) {
        const offending = firstUnsupportedExpression(node.expression);
        if (offending !== undefined) {
          this.#host.fail(
            offending,
            CODES.statement,
            'a setup condition cannot contain a nested write or JSX',
          );
          return false;
        }
        return (
          visit(node.thenStatement) &&
          (node.elseStatement === undefined || visit(node.elseStatement))
        );
      }
      const value = ts.isExpressionStatement(node) ? unwrap(node.expression) : node;
      if (!isAssignment(value) || !ts.isIdentifier(value.left)) {
        this.#host.fail(
          node,
          CODES.form,
          'a non-returning setup condition accepts only assignments to initialized setup locals',
        );
        return false;
      }
      const binding = this.#host.resolved.resolveIdentifier(value.left);
      const start = binding?.declarationSpan.start;
      if (
        binding?.declarations[0]?.kind !== 'let' ||
        binding.value !== 'plain' ||
        start === undefined ||
        !resources.some(
          (resource) =>
            resource.span.start === start &&
            resource.kind === 'local' &&
            resource.expression !== null,
        )
      ) {
        this.#host.fail(
          value.left,
          CODES.statement,
          'a setup assignment must write a previously initialized plain let binding from this component',
        );
        return false;
      }
      const offending = firstUnsupportedExpression(value.right);
      if (offending !== undefined) {
        this.#host.fail(
          offending,
          CODES.statement,
          'a setup assignment cannot contain a nested write or JSX',
        );
        return false;
      }
      this.#setupAssignments.add(value);
      this.#mutableStarts.add(start);
      return true;
    };
    const previousAssignments = this.#setupAssignments.size;
    if (!visit(statement)) return false;
    if (this.#setupAssignments.size === previousAssignments) {
      this.#host.fail(
        statement,
        CODES.form,
        'a non-returning setup condition needs an assignment to a setup local',
      );
      return false;
    }
    return true;
  }

  isMutable(resource: FunctionModelResource): boolean {
    return this.#mutableStarts.has(resource.span.start);
  }

  checkEscapingWrites(body: ts.ConciseBody): void {
    const findMutable = (node: ts.Node): ts.Identifier | undefined => {
      if (ts.isIdentifier(node) && isValueIdentifier(node)) {
        const binding = this.#host.resolved.resolveIdentifier(node);
        if (binding !== undefined && this.#mutableStarts.has(binding.declarationSpan.start)) {
          return node;
        }
      }
      return ts.forEachChild(node, findMutable);
    };
    const visit = (node: ts.Node): void => {
      let target: ts.Node | undefined;
      if (isAssignment(node) && !this.#setupAssignments.has(node)) target = node.left;
      if (isUpdate(node)) target = node.operand;
      if (ts.isForInStatement(node) || ts.isForOfStatement(node)) target = node.initializer;
      const offending = target === undefined ? undefined : findMutable(target);
      if (offending !== undefined) {
        this.#host.fail(
          offending,
          CODES.statement,
          'a mutable setup snapshot cannot be written outside setup',
        );
      }
      ts.forEachChild(node, visit);
    };
    visit(body);
  }
}

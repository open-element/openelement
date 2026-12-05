/** Lower component setup and early returns onto the private condition model. */

import ts from 'typescript';
import {
  alwaysReturns,
  buildSharedFallbackGuard,
  type GuardArm,
} from './component-switch-grammar.ts';
import type { EvaluationMode } from './scope-resolution.ts';
import { sourceSpan as spanOf, unwrapExpression as unwrap } from './scope-resolution-contract.ts';
import { isAndExpression, isDynamicTextArm } from './conditional-arm-grammar.ts';
import type {
  FunctionExpressionRef,
  FunctionModelBranchLocal,
  FunctionModelCondition,
  FunctionModelNode,
} from './function-frontend.ts';

/** Reuse the class frontend's admission codes for equivalent authored constructs. */
export const CODES = {
  /** No component found / component shape outside the admitted model. */
  shape: 'OEC9040',
  /** A statement outside the admitted component body grammar. */
  statement: 'OEC9041',
  /** A declaration or JSX form outside the admitted component grammar. */
  form: 'OEC9042',
  /** A read/expression refused by A1/A2/A3 (original code kept in message). */
  expression: 'OEC9043',
  /** A security sink the function model refuses on its own. */
  security: 'OEC9044',
} as const;

export { spanOf, unwrap };

export function isJsxLike(node: ts.Node): boolean {
  return (
    ts.isJsxElement(node) ||
    ts.isJsxSelfClosingElement(node) ||
    ts.isJsxFragment(node) ||
    ts.isConditionalExpression(node) ||
    (ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
  );
}

/** The part of a discovered component candidate this module needs. */
export interface ComponentBodyCandidate {
  readonly node: { readonly body?: ts.ConciseBody };
}

/**
 * A function is a component when its body returns JSX-like output. Helpers that
 * never return JSX are module-local functions, not components.
 *
 * Follow block and guard returns without treating nested callbacks as components.
 * A component with a JSX return can also take a text or empty branch.
 */
export function isComponentShape(candidate: ComponentBodyCandidate): boolean {
  const body = candidate.node.body;
  if (body === undefined) return false;
  if (!ts.isBlock(body)) return isJsxLike(unwrap(body));
  const values = collectComponentReturns(body.statements).map(
    (statement) => statement.expression && unwrap(statement.expression),
  );
  return (
    values.length > 0 &&
    (values.every((value) => value !== undefined && isJsxLike(value)) ||
      values.some((value) => value !== undefined && containsJsxValue(value)))
  );
}

function isReturningGuard(node: ts.Statement): boolean {
  return (
    (ts.isIfStatement(node) || ts.isSwitchStatement(node)) &&
    collectComponentReturns([node]).length > 0
  );
}

function containsJsxValue(node: ts.Node): boolean {
  const value = unwrap(node);
  if (ts.isConditionalExpression(value)) {
    return containsJsxValue(value.whenTrue) || containsJsxValue(value.whenFalse);
  }
  if (
    ts.isBinaryExpression(value) &&
    value.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
  ) {
    return containsJsxValue(value.right);
  }
  return ts.isJsxElement(value) || ts.isJsxSelfClosingElement(value) || ts.isJsxFragment(value);
}

/**
 * Every `return` reachable through the component-body RETURN positions, in
 * authored order. Only direct returns, top-level `if` branches and blocks are
 * walked: a loop/helper/arrow body never turns a module-local function into a
 * component.
 */
function collectComponentReturns(statements: readonly ts.Statement[]): ts.ReturnStatement[] {
  const found: ts.ReturnStatement[] = [];
  const visit = (statement: ts.Statement): void => {
    if (ts.isReturnStatement(statement)) {
      found.push(statement);
      return;
    }
    if (ts.isIfStatement(statement)) {
      visit(statement.thenStatement);
      if (statement.elseStatement !== undefined) visit(statement.elseStatement);
      return;
    }
    if (ts.isSwitchStatement(statement)) {
      for (const clause of statement.caseBlock.clauses) {
        for (const nested of clause.statements) visit(nested);
      }
      return;
    }
    if (ts.isBlock(statement)) {
      for (const nested of statement.statements) visit(nested);
    }
  };
  for (const statement of statements) visit(statement);
  return found;
}

/**
 * The frontend operations the body grammar drives. The frontend owns the model
 * and the expression lowering; this module owns the statement admission and the
 * lowering onto condition nodes, exactly like a parser over a lowerer port.
 */
export interface ComponentBodyHost {
  readonly sourceFile: ts.SourceFile;
  /** The component function node (span anchor for component-shape refusals). */
  readonly componentNode: ts.Node;
  /** Lower one setup statement; `false` when the statement is not a setup statement. */
  setupStatement(statement: ts.Statement): boolean;
  setupCondition(statement: ts.IfStatement): void;
  /** Report one source-located `OEC90xx` diagnostic. */
  fail(node: ts.Node, code: string, message: string): void;
  /** Lower an expression in the given mode (registry-backed). */
  expression(node: ts.Node, mode: EvaluationMode): FunctionExpressionRef | null;
  /** Lower a JSX branch value (`JSX` or nullish) onto model nodes. */
  branch(node: ts.Node): readonly FunctionModelNode[];
  branchLocals(statement: ts.VariableStatement): readonly FunctionModelBranchLocal[];
  mutableBranchLocal(
    statement: ts.VariableStatement,
    assignments: readonly ts.ExpressionStatement[],
    block: ts.Block,
  ): FunctionModelBranchLocal | null;
}

/** Only an if containing a component return starts the early-return grammar. */
export function buildComponentBody(
  host: ComponentBodyHost,
  body: ts.Block,
): readonly FunctionModelNode[] | null {
  return body.statements.some(isReturningGuard)
    ? (buildGuardSequence(host, body.statements)?.nodes ?? null)
    : buildStraightLineBody(host, body);
}

function buildStraightLineBody(
  host: ComponentBodyHost,
  body: ts.Block,
): readonly FunctionModelNode[] | null {
  let returnExpression: ts.Expression | null = null;
  for (const statement of body.statements) {
    if (host.setupStatement(statement)) continue;
    if (ts.isIfStatement(statement) && returnExpression === null) {
      host.setupCondition(statement);
      continue;
    }
    if (ts.isReturnStatement(statement)) {
      if (returnExpression !== null) {
        host.fail(statement, CODES.statement, 'a component has exactly one return');
        return null;
      }
      if (statement.expression === undefined) {
        host.fail(statement, CODES.statement, 'the return must produce JSX');
        return null;
      }
      returnExpression = statement.expression;
      continue;
    }
    host.fail(
      statement,
      CODES.statement,
      `statement '${statementKindName(statement)}' is outside the admitted component grammar`,
    );
  }
  if (returnExpression === null) {
    host.fail(host.componentNode, CODES.shape, 'a component needs one JSX return');
    return null;
  }
  return buildComponentReturn(host, returnExpression);
}

/**
 * Preserve the authored sequence. Declarations before the first top-level
 * guard are instance setup; declarations after it belong to that guard's
 * continuation. A nested block starts a new lexical arm.
 */
function buildGuardSequence(
  host: ComponentBodyHost,
  statements: readonly ts.Statement[],
  block?: ts.Block,
): GuardArm | null {
  const guards: Array<{
    statement: ts.IfStatement | ts.SwitchStatement;
    next: ts.Statement | undefined;
    locals: FunctionModelBranchLocal[];
  }> = [];
  let locals: FunctionModelBranchLocal[] = [];
  let finalReturn: ts.ReturnStatement | null = null;
  for (let index = 0; index < statements.length; index += 1) {
    const statement = statements[index]!;
    if (
      block === undefined &&
      ts.isFunctionDeclaration(statement) &&
      host.setupStatement(statement)
    )
      continue;
    if (finalReturn !== null) {
      host.fail(
        statement,
        CODES.statement,
        `statement '${statementKindName(statement)}' is unreachable: the component's final return must be the last statement`,
      );
      return null;
    }
    if (block === undefined && guards.length === 0) {
      if (host.setupStatement(statement)) continue;
      if (ts.isIfStatement(statement) && !isReturningGuard(statement)) {
        host.setupCondition(statement);
        continue;
      }
    }
    if (ts.isVariableStatement(statement)) {
      // A returning block or the component's post-guard continuation can
      // publish its resulting snapshot through the selected arm.
      const scope = statement.parent;
      if (
        ts.isBlock(scope) &&
        (statement.declarationList.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Let &&
        ts.isReturnStatement(statements.at(-1)!)
      ) {
        const assignments: ts.ExpressionStatement[] = [];
        for (let next = statements[index + 1]; next && ts.isExpressionStatement(next);) {
          assignments.push(next);
          index += 1;
          next = statements[index + 1];
        }
        if (assignments.length > 0) {
          const local = host.mutableBranchLocal(statement, assignments, scope);
          if (local === null) return null;
          locals.push(local);
          continue;
        }
      }
      locals.push(...host.branchLocals(statement));
      continue;
    }
    if (ts.isIfStatement(statement) || ts.isSwitchStatement(statement)) {
      const next = statements
        .slice(index + 1)
        .find((child) => block !== undefined || !ts.isFunctionDeclaration(child));
      guards.push({ statement, next, locals });
      locals = [];
      continue;
    }
    if (ts.isReturnStatement(statement)) {
      if (statement.expression === undefined) {
        host.fail(statement, CODES.statement, 'the return must produce JSX');
        return null;
      }
      finalReturn = statement;
      continue;
    }
    const singleGuardStatement = block?.statements.length === 1;
    host.fail(
      singleGuardStatement ? statement : (block ?? statement),
      singleGuardStatement ? CODES.form : CODES.statement,
      `statement '${statementKindName(statement)}' is outside the admitted component grammar`,
    );
    return null;
  }

  let continuation =
    finalReturn === null ? null : { nodes: guardOutput(host, finalReturn.expression!), locals };
  for (let index = guards.length - 1; index >= 0; index -= 1) {
    const { statement, next, locals } = guards[index]!;
    const guard = buildGuard(host, statement, continuation);
    if (guard === null) return null;
    if (guard.terminal && next !== undefined) {
      host.fail(
        next,
        CODES.statement,
        ts.isReturnStatement(next)
          ? 'the final return is unreachable: the guard chain returns on every path'
          : 'this statement is unreachable: the preceding guard chain returns on every path',
      );
      return null;
    }
    continuation = { nodes: [guard.node], locals };
  }
  if (continuation === null && block !== undefined) {
    host.fail(block, CODES.statement, 'an early-return guard block must return on every path');
  }
  return continuation;
}

/** Share the guard output grammar for a returned conditional or `&&` that has a JSX value. */
export function buildComponentReturn(
  host: ComponentBodyHost,
  output: ts.Expression,
): readonly FunctionModelNode[] {
  const value = unwrap(output);
  if (ts.isConditionalExpression(value) && containsJsxValue(value)) {
    return guardOutput(host, value);
  }
  // `containsJsxValue` looks only at an `&&`'s right side.
  if (isAndExpression(value) && containsJsxValue(value)) {
    return guardOutput(host, value as ts.Expression);
  }
  return host.branch(output);
}

function guardOutput(host: ComponentBodyHost, node: ts.Expression): readonly FunctionModelNode[] {
  const value = unwrap(node);
  if (ts.isStringLiteralLike(value)) {
    return [{ kind: 'text', value: value.text, span: spanOf(host.sourceFile, value) }];
  }
  if (ts.isConditionalExpression(value)) {
    const test = host.expression(value.condition, 'inline');
    if (test === null) return [];
    return [
      {
        kind: 'condition',
        test,
        consequent: guardOutput(host, value.whenTrue),
        alternate: guardOutput(host, value.whenFalse),
        span: spanOf(host.sourceFile, value),
      },
    ];
  }
  // `a && b` is a condition with an empty false arm. The right side takes the
  // branch grammar exactly as in a slot, so `c && 't'` is refused at `'t'`.
  if (isAndExpression(value)) {
    const and = value as ts.BinaryExpression;
    const test = host.expression(and.left, 'inline');
    if (test === null) return [];
    return [
      {
        kind: 'condition',
        test,
        consequent: host.branch(and.right),
        alternate: [],
        span: spanOf(host.sourceFile, value),
      },
    ];
  }
  if (isDynamicTextArm(value)) {
    const expression = host.expression(value, 'inline');
    return expression === null
      ? []
      : [{ kind: 'dynamic-text', expression, span: spanOf(host.sourceFile, value) }];
  }
  return host.branch(node);
}

/** A nested guard with no intervening statements can share the enclosing false arm. */
function nestedFallthroughGuard(statement: ts.IfStatement): ts.IfStatement | undefined {
  if (statement.elseStatement !== undefined) return undefined;
  const then = statement.thenStatement;
  const child = ts.isBlock(then) && then.statements.length === 1 ? then.statements[0]! : then;
  return ts.isIfStatement(child) && child.elseStatement === undefined ? child : undefined;
}

function needsSharedFallback(statement: ts.IfStatement): boolean {
  const nested = nestedFallthroughGuard(statement);
  if (nested !== undefined) return needsSharedFallback(nested);
  return (
    ((ts.isBlock(statement.thenStatement) || ts.isIfStatement(statement.thenStatement)) &&
      !alwaysReturns(statement.thenStatement)) ||
    (statement.elseStatement !== undefined &&
      ts.isBlock(statement.elseStatement) &&
      !alwaysReturns(statement.elseStatement))
  );
}

function buildGuard(
  host: ComponentBodyHost,
  statement: ts.IfStatement | ts.SwitchStatement,
  continuation: GuardArm | null,
): { readonly node: FunctionModelCondition; readonly terminal: boolean } | null {
  const test = host.expression(statement.expression, 'inline');
  if (test === null) return null;
  if (ts.isSwitchStatement(statement)) {
    const terminal = alwaysReturns(statement);
    if (!terminal && continuation === null) {
      host.fail(
        statement,
        CODES.statement,
        'a switch that can fall through must be followed by another guard or a final return',
      );
      return null;
    }
    const node = buildSharedFallbackGuard(
      host,
      statement,
      test,
      continuation ?? { nodes: [], locals: [] },
      (value) => guardOutput(host, value),
    );
    return node === null ? null : { node, terminal };
  }
  if (
    continuation !== null &&
    needsSharedFallback(statement) &&
    collectComponentReturns([statement]).length > 0
  ) {
    const node = buildSharedFallbackGuard(host, statement, test, continuation, (value) =>
      guardOutput(host, value),
    );
    return node === null ? null : { node, terminal: false };
  }
  const andTests: FunctionExpressionRef[] = [];
  let guard = statement;
  if (continuation !== null) {
    for (
      let nested = nestedFallthroughGuard(guard);
      nested !== undefined;
      nested = nestedFallthroughGuard(guard)
    ) {
      const nestedTest = host.expression(nested.expression, 'inline');
      if (nestedTest === null) return null;
      andTests.push(nestedTest);
      guard = nested;
    }
  }
  const consequent = buildGuardArm(host, guard.thenStatement, 'then');
  if (consequent === null) return null;

  let alternate: GuardArm | null;
  let terminal = false;
  const elseStatement = guard.elseStatement;
  if (elseStatement === undefined) {
    if (continuation === null) {
      host.fail(
        statement,
        CODES.statement,
        'an early-return guard without an else must be followed by another guard or a final return',
      );
      return null;
    }
    alternate = continuation;
  } else if (ts.isIfStatement(elseStatement)) {
    const nested = buildGuard(host, elseStatement, continuation);
    if (nested === null) return null;
    alternate = { nodes: [nested.node], locals: [] };
    terminal = nested.terminal;
  } else {
    alternate = buildGuardArm(host, elseStatement, 'else');
    if (alternate === null) return null;
    terminal = true;
  }

  return {
    node: {
      kind: 'condition',
      test,
      ...(andTests.length > 0 ? { andTests } : {}),
      consequent: consequent.nodes,
      alternate: alternate.nodes,
      ...(consequent.locals.length > 0 ? { consequentLocals: consequent.locals } : {}),
      ...(alternate.locals.length > 0 ? { alternateLocals: alternate.locals } : {}),
      span: spanOf(host.sourceFile, statement),
    },
    terminal,
  };
}

function buildGuardArm(
  host: ComponentBodyHost,
  statement: ts.Statement,
  label: 'then' | 'else',
): GuardArm | null {
  if (ts.isBlock(statement)) return buildGuardSequence(host, statement.statements, statement);
  if (!ts.isReturnStatement(statement)) {
    host.fail(
      statement,
      CODES.form,
      `an early-return guard's ${label}-branch must be a single \`return <JSX/>\``,
    );
    return null;
  }
  if (statement.expression === undefined) {
    host.fail(statement, CODES.statement, 'the return must produce JSX');
    return null;
  }
  return { nodes: guardOutput(host, statement.expression), locals: [] };
}

function statementKindName(statement: ts.Statement): string {
  return ts.isVariableStatement(statement) ? 'VariableStatement' : ts.SyntaxKind[statement.kind];
}

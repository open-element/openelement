/** Native switch control flow extends the shared lexical return selector. */
import ts from 'typescript';
import { CODES } from './compiler-diagnostics.ts';
import type { ComponentBodyHost } from './component-body-grammar.ts';
import { GUARD_FALLTHROUGH } from './function-model.ts';
import { sourceSpan as spanOf } from './scope-resolution-contract.ts';
import type {
  FunctionExpressionRef,
  FunctionModelBranchLocal,
  FunctionModelCondition,
  FunctionModelGuardStep,
  FunctionModelNode,
} from './function-model.ts';

export interface GuardArm {
  readonly nodes: readonly FunctionModelNode[];
  readonly locals: readonly FunctionModelBranchLocal[];
}

type Completion = 'normal' | 'return' | 'break';

function sequenceCompletion(statements: readonly ts.Statement[]): Set<Completion> {
  const result = new Set<Completion>(['normal']);
  for (const statement of statements) {
    if (!result.delete('normal')) break;
    for (const completion of statementCompletion(statement)) result.add(completion);
  }
  return result;
}

function statementCompletion(statement: ts.Statement): Set<Completion> {
  if (ts.isReturnStatement(statement)) return new Set(['return']);
  if (ts.isBreakStatement(statement)) return new Set(['break']);
  if (ts.isBlock(statement)) return sequenceCompletion(statement.statements);
  if (ts.isIfStatement(statement)) {
    return new Set([
      ...statementCompletion(statement.thenStatement),
      ...(statement.elseStatement === undefined
        ? (['normal'] as const)
        : statementCompletion(statement.elseStatement)),
    ]);
  }
  if (ts.isSwitchStatement(statement)) {
    const clauses = statement.caseBlock.clauses;
    const result = new Set<Completion>();
    if (!clauses.some(ts.isDefaultClause)) result.add('normal');
    for (let index = 0; index < clauses.length; index += 1) {
      for (const completion of sequenceCompletion(
        clauses.slice(index).flatMap((clause) => [...clause.statements]),
      )) {
        result.add(completion === 'break' ? 'normal' : completion);
      }
    }
    return result;
  }
  return new Set(['normal']);
}

export function alwaysReturns(statement: ts.Statement): boolean {
  const completions = statementCompletion(statement);
  return completions.size === 1 && completions.has('return');
}

/** Every fallthrough shares one alternate; actual returns carry their lexical snapshots. */
export function buildSharedFallbackGuard(
  host: ComponentBodyHost,
  statement: ts.IfStatement | ts.SwitchStatement,
  test: FunctionExpressionRef,
  continuation: GuardArm,
  output: (node: ts.Expression) => readonly FunctionModelNode[],
): FunctionModelCondition | null {
  const span = spanOf(host.sourceFile, statement);
  const selector = span.start;
  const arms: GuardArm[] = [];
  let invalid = false;

  function visit(
    node: ts.Statement,
    visible: readonly FunctionModelBranchLocal[],
    steps: FunctionModelGuardStep[],
    inSwitch = false,
  ): void {
    if (ts.isBlock(node)) {
      const scoped = [...visible];
      // Every authored block is its own lexical scope, so each one owns a fresh
      // step list wrapped in a `block` step: two sibling blocks that declare the
      // same name emit two `const` declarations in two different generated
      // scopes instead of one redeclaration in the enclosing arm.
      const body: FunctionModelGuardStep[] = [];
      let returned = false;
      for (const child of node.statements) {
        if (inSwitch && ts.isEmptyStatement(child)) continue;
        if (returned) {
          host.fail(
            child,
            CODES.statement,
            'this statement is unreachable: the preceding guard chain returns on every path',
          );
          invalid = true;
          break;
        }
        if (ts.isVariableStatement(child)) {
          const locals = host.branchLocals(child);
          body.push({ kind: 'locals', locals });
          scoped.push(...locals);
        } else {
          visit(child, scoped, body, inSwitch);
        }
        returned = inSwitch ? !statementCompletion(child).has('normal') : alwaysReturns(child);
      }
      steps.push({ kind: 'block', steps: body });
      return;
    }
    if (ts.isIfStatement(node)) {
      const ref = node === statement ? test : host.expression(node.expression, 'inline');
      if (ref === null) {
        invalid = true;
        return;
      }
      const then: FunctionModelGuardStep[] = [];
      const otherwise: FunctionModelGuardStep[] = [];
      visit(node.thenStatement, visible, then, inSwitch);
      if (node.elseStatement !== undefined) visit(node.elseStatement, visible, otherwise, inSwitch);
      steps.push({ kind: 'test', test: ref, then, otherwise });
      return;
    }
    if (ts.isSwitchStatement(node)) {
      const discriminant = node === statement ? test : host.expression(node.expression, 'inline');
      if (discriminant === null) {
        invalid = true;
        return;
      }
      const clauses = node.caseBlock.clauses.map((clause) => {
        const label = ts.isCaseClause(clause) ? host.expression(clause.expression, 'inline') : null;
        if (ts.isCaseClause(clause) && label === null) invalid = true;
        const body: FunctionModelGuardStep[] = [];
        let completed = false;
        for (const child of clause.statements) {
          if (ts.isEmptyStatement(child)) continue;
          if (completed) {
            host.fail(
              child,
              CODES.statement,
              'this statement is unreachable: the preceding switch arm exits',
            );
            invalid = true;
            break;
          }
          visit(child, visible, body, true);
          completed = !statementCompletion(child).has('normal');
        }
        return { test: label, steps: body };
      });
      steps.push({ kind: 'switch', test: discriminant, clauses });
      return;
    }
    if (inSwitch && ts.isBreakStatement(node) && node.label === undefined) {
      steps.push({ kind: 'break' });
      return;
    }
    if (ts.isReturnStatement(node) && node.expression !== undefined) {
      const arm = GUARD_FALLTHROUGH + 1 + arms.length;
      const captures = [...new Map(visible.map((local) => [local.binding.name, local])).values()];
      arms.push({
        nodes: output(node.expression),
        locals: captures.map((local, index) => ({ ...local, guardCapture: { selector, index } })),
      });
      steps.push({ kind: 'select', arm, captures: captures.map((local) => local.binding) });
      return;
    }
    host.fail(
      node,
      CODES.statement,
      `statement '${ts.isVariableStatement(node) ? 'VariableStatement' : ts.SyntaxKind[node.kind]}' is outside the admitted component grammar`,
    );
    invalid = true;
  }

  const steps: FunctionModelGuardStep[] = [];
  visit(statement, [], steps);
  if (invalid) return null;
  if (arms.length === 0) {
    host.fail(statement, CODES.statement, 'an early-return guard must return on at least one path');
    return null;
  }

  let matched = arms.at(-1)!;
  for (let index = arms.length - 2; index >= 0; index -= 1) {
    const arm = arms[index]!;
    matched = {
      locals: [],
      nodes: [
        {
          kind: 'condition',
          test,
          span,
          guardMatch: { selector, arm: GUARD_FALLTHROUGH + 1 + index },
          consequent: arm.nodes,
          alternate: matched.nodes,
          ...(arm.locals.length > 0 ? { consequentLocals: arm.locals } : {}),
          ...(matched.locals.length > 0 ? { alternateLocals: matched.locals } : {}),
        },
      ],
    };
  }
  return {
    kind: 'condition',
    test,
    span,
    guardSelection: { selector, steps },
    consequent: matched.nodes,
    alternate: continuation.nodes,
    ...(matched.locals.length > 0 ? { consequentLocals: matched.locals } : {}),
    ...(continuation.locals.length > 0 ? { alternateLocals: continuation.locals } : {}),
  };
}

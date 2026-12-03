// Single-file cohesion is deliberate: this module is the component-body statement
// grammar (setup statements + the `16b-ER` early-return guard slice + component
// shape detection) and the `OEC9040` diagnostic vocabulary it speaks. It is one
// semantic grouping, split out of the function frontend so that file can stay at
// its served size; the frontend owns the model/expression lowering this grammar
// drives, and the two meet at the {@linkcode ComponentBodyHost} port. Nothing
// here is serialized, package-exported or written to disk.
/**
 * Component body statement grammar (compiler-private).
 *
 * The body of a function component is a setup function, not a general method.
 * This module owns exactly which statements that body may spell and how they
 * lower onto the existing model nodes:
 *
 * - the straight-line grammar: setup statements (declarations + erased
 *   lifecycle/context intrinsics), then one JSX return — unchanged from the
 *   pre-slice frontend;
 * - the `16b-ER` early-return guard grammar (issue #1819): derived locals stay
 *   at the top, then one or more `if (<condition>) return <JSX/>;` guards
 *   (optionally an `else if` / `else return <JSX/>` chain), then an optional
 *   final `return <JSX/>;`. The guard chain lowers to NESTED `condition` roots —
 *   the same node kind an inline JSX conditional already uses — so the existing
 *   mount/claim/SSR/update/dispose emitters carry it with no new runtime and no
 *   second control-flow mechanism.
 *
 * Anything outside that subset fails closed with a source-located `OEC90xx`
 * diagnostic through the host `fail` port: a statement after a guard, a branch
 * that is not a single `return <JSX/>`, a guard chain that does not cover every
 * path, dead code after a terminal chain, and so on.
 */

import ts from 'typescript';
import type { EvaluationMode, SourceSpan } from './scope-resolution.ts';
import type {
  FunctionExpressionRef,
  FunctionModelCondition,
  FunctionModelNode,
} from './function-frontend.ts';

// ─── Diagnostics vocabulary (new codes, documented for review) ──────────────

/**
 * Function-frontend diagnostics. Codes `OEC9010`/`OEC9011`/`OEC9017` are the
 * EXISTING Alpha15 admission/security codes, reused verbatim by the shared
 * predicates so parity holds for equivalent authored constructs. The `OEC9040`
 * band is new to this slice and documented here; `OEC9043` carries a private
 * `OEIR_*` refusal in its message until A4 promotes the vocabulary.
 */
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

// ─── Shared AST helpers ────────────────────────────────────────────────────

export function spanOf(sourceFile: ts.SourceFile, node: ts.Node): SourceSpan {
  const start = node.getStart(sourceFile);
  const end = node.getEnd();
  const position = sourceFile.getLineAndCharacterOfPosition(start);
  return {
    file: sourceFile.fileName,
    start,
    end,
    line: position.line + 1,
    column: position.character + 1,
  };
}

/** Unwrap the transparent wrappers the admitted grammar allows around JSX. */
export function unwrap(node: ts.Node): ts.Node {
  let current = node;
  for (;;) {
    if (
      ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isNonNullExpression(current) ||
      ts.isTypeAssertionExpression(current)
    ) {
      current = current.expression;
      continue;
    }
    return current;
  }
}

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

// ─── Component shape ───────────────────────────────────────────────────────

/** The part of a discovered component candidate this module needs. */
export interface ComponentBodyCandidate {
  readonly node: { readonly body?: ts.ConciseBody };
}

/**
 * A function is a component when its body returns JSX-like output. Helpers that
 * never return JSX are module-local functions, not components.
 *
 * The return positions are the ones the component-body grammar admits: a direct
 * return, the then/else branch of a top-level early-return guard, and a
 * single-statement block. Every return reached through those positions must be
 * JSX-like; a function that returns JSX on one path and a non-JSX value on
 * another is NOT silently treated as a helper — it stays a component candidate
 * and the builder refuses the non-JSX path with a source-located diagnostic.
 */
export function isComponentShape(candidate: ComponentBodyCandidate): boolean {
  const body = candidate.node.body;
  if (body === undefined) return false;
  if (!ts.isBlock(body)) return isJsxLike(unwrap(body));
  const returns = collectComponentReturns(body.statements);
  if (returns.length === 0) return false;
  return returns.every(
    (statement) => statement.expression !== undefined && isJsxLike(unwrap(statement.expression)),
  );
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
    if (ts.isBlock(statement)) {
      for (const nested of statement.statements) visit(nested);
    }
  };
  for (const statement of statements) visit(statement);
  return found;
}

// ─── Body grammar port ─────────────────────────────────────────────────────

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
  /** Report one source-located `OEC90xx` diagnostic. */
  fail(node: ts.Node, code: string, message: string): void;
  /** Lower an expression in the given mode (registry-backed). */
  expression(node: ts.Node, mode: EvaluationMode): FunctionExpressionRef | null;
  /** Lower a JSX branch value (`JSX` or nullish) onto model nodes. */
  branch(node: ts.Node): readonly FunctionModelNode[];
}

/**
 * Lower a block component body. A body with a top-level `if` enters the
 * early-return guard grammar; every other body keeps the pre-slice straight-line
 * grammar byte-for-byte. The guard grammar is a superset of the same setup
 * statements, so no previously admitted body changes meaning.
 */
export function buildComponentBody(
  host: ComponentBodyHost,
  body: ts.Block,
): readonly FunctionModelNode[] | null {
  return body.statements.some((statement) => ts.isIfStatement(statement))
    ? buildGuardedBody(host, body)
    : buildStraightLineBody(host, body);
}

/**
 * The pre-slice straight-line component body: setup statements followed by one
 * JSX return. Unchanged semantics (a non-admitted statement is reported and the
 * walk continues, exactly as before this slice).
 */
function buildStraightLineBody(
  host: ComponentBodyHost,
  body: ts.Block,
): readonly FunctionModelNode[] | null {
  let returnExpression: ts.Expression | null = null;
  for (const statement of body.statements) {
    if (host.setupStatement(statement)) continue;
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
  return host.branch(returnExpression);
}

/**
 * `16b-ER` — the early-return guard body grammar.
 *
 * Admitted statement order: the same setup statements as the straight-line
 * grammar (declarations + erased lifecycle/context intrinsics), then one or
 * more top-level `if (<admitted condition>) return <JSX/>;` guards, optionally
 * chained through `else if` / `else return <JSX/>`, then an OPTIONAL final
 * `return <JSX/>;` (required when the chain does not already return on every
 * path; forbidden when it does).
 *
 * Lowering REUSES the existing condition node: the guard chain becomes nested
 * `condition` roots in authored order, with the final return as the innermost
 * alternate (or the tail of the last `else if`). Not admitted (source-located
 * refusals): a declaration or side-effecting statement after a guard, a
 * statement after the final return, a guard branch that is not a single
 * `return <JSX/>`, and an `else` body that is neither a return nor another `if`.
 */
function buildGuardedBody(
  host: ComponentBodyHost,
  body: ts.Block,
): readonly FunctionModelNode[] | null {
  const guards: ts.IfStatement[] = [];
  let finalReturn: ts.ReturnStatement | null = null;
  for (const statement of body.statements) {
    if (finalReturn !== null) {
      host.fail(
        statement,
        CODES.statement,
        `statement '${statementKindName(statement)}' is unreachable: the component's final return must be the last statement`,
      );
      return null;
    }
    if (host.setupStatement(statement)) {
      if (guards.length > 0) {
        host.fail(
          statement,
          CODES.statement,
          `statement '${statementKindName(statement)}' is outside the admitted guard slice: setup declarations and lifecycle intrinsics must precede the first early-return guard`,
        );
        return null;
      }
      continue;
    }
    if (ts.isIfStatement(statement)) {
      guards.push(statement);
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
    host.fail(
      statement,
      CODES.statement,
      `statement '${statementKindName(statement)}' is outside the admitted component grammar`,
    );
    return null;
  }

  // Build the chain back to front: each guard's branch-false continuation is
  // the next guard's condition node (or the final return's nodes). `null` means
  // the chain does not cover every path, which is only legal when a guard's
  // `else` returns.
  let continuation: readonly FunctionModelNode[] | null =
    finalReturn === null ? null : host.branch(finalReturn.expression!);
  for (let index = guards.length - 1; index >= 0; index -= 1) {
    const guard = buildGuard(host, guards[index]!, continuation);
    if (guard === null) return null;
    if (guard.terminal) {
      if (index !== guards.length - 1) {
        host.fail(
          guards[index + 1]!,
          CODES.statement,
          'this early-return guard is unreachable: the preceding guard chain returns on every path',
        );
        return null;
      }
      if (finalReturn !== null) {
        host.fail(
          finalReturn,
          CODES.statement,
          'the final return is unreachable: the guard chain returns on every path',
        );
        return null;
      }
    }
    continuation = [guard.node];
  }
  return continuation;
}

/**
 * Lower one early-return guard into the existing condition node.
 *
 * `continuation` is what renders when this guard's test is false AND the guard
 * has no `else`; `null` means no such path exists, so the absent-else form is a
 * coverage failure. Returns the node plus whether the guard chain is `terminal`
 * (a path in the `else` chain is a `return`, so nothing after this guard is
 * reachable).
 */
function buildGuard(
  host: ComponentBodyHost,
  statement: ts.IfStatement,
  continuation: readonly FunctionModelNode[] | null,
): { readonly node: FunctionModelCondition; readonly terminal: boolean } | null {
  const test = host.expression(statement.expression, 'inline');
  if (test === null) return null;
  const thenReturn = guardReturn(host, statement.thenStatement, 'then');
  if (thenReturn === null) return null;
  const consequent = host.branch(thenReturn.expression!);

  let alternate: readonly FunctionModelNode[] | null;
  let terminal = false;
  const elseStatement = statement.elseStatement;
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
    alternate = [nested.node];
    terminal = nested.terminal;
  } else {
    const elseReturn = guardReturn(host, elseStatement, 'else');
    if (elseReturn === null) return null;
    alternate = host.branch(elseReturn.expression!);
    terminal = true;
  }

  return {
    node: {
      kind: 'condition',
      test,
      consequent,
      alternate,
      span: spanOf(host.sourceFile, statement),
    },
    terminal,
  };
}

/**
 * The single `return <JSX/>` a guard branch position must spell. A one-return
 * block is the same shape with braces; any other statement (a side effect, a
 * second return, a nested statement) is refused at its own span.
 */
function guardReturn(
  host: ComponentBodyHost,
  statement: ts.Statement,
  label: 'then' | 'else',
): ts.ReturnStatement | null {
  let target = statement;
  if (ts.isBlock(target)) {
    if (target.statements.length !== 1) {
      host.fail(
        target,
        CODES.statement,
        `an early-return guard's ${label}-branch must be a single \`return <JSX/>\``,
      );
      return null;
    }
    target = target.statements[0]!;
  }
  if (!ts.isReturnStatement(target)) {
    host.fail(
      target,
      CODES.form,
      `an early-return guard's ${label}-branch must be a single \`return <JSX/>\``,
    );
    return null;
  }
  if (target.expression === undefined) {
    host.fail(target, CODES.statement, 'the return must produce JSX');
    return null;
  }
  return target;
}

/**
 * `ts.SyntaxKind[...]` prints `FirstStatement` for a variable statement (the
 * enum aliases it); name the common case the way an author reads it.
 */
function statementKindName(statement: ts.Statement): string {
  return ts.isVariableStatement(statement) ? 'VariableStatement' : ts.SyntaxKind[statement.kind];
}

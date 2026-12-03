/**
 * The prototype's expression screening: TypeScript/JSX-only syntax, statement
 * injection, and the parse/embed boundary for authored expressions.
 *
 * Split out of `generate.ts` (Alpha18 wave 5) as a verbatim move; the entry
 * re-exports this module's surface unchanged.
 */

import ts from 'typescript';
import type { IrSpan } from '../../../../src/internal/compiler/semantic-ir/types.ts';
import type { EmitState } from './leaf-codegen-contract.ts';
import { error } from './leaf-codegen-state.ts';

/** TS/JSX-only syntax that cannot be emitted as plain JavaScript. */
export function tsOnlySyntaxReason(node: ts.Node): string | null {
  if (ts.isAsExpression(node)) return "'as' type assertions";
  if (ts.isSatisfiesExpression(node)) return "'satisfies' expressions";
  if (ts.isNonNullExpression(node)) return "non-null '!' assertions";
  if (ts.isTypeAssertionExpression(node)) return 'angle-bracket type assertions';
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) {
    return 'JSX';
  }
  const typed = node as ts.Node & {
    readonly typeArguments?: ts.NodeArray<ts.Node>;
    readonly typeParameters?: ts.NodeArray<ts.Node>;
  };
  if (typed.typeArguments !== undefined && typed.typeArguments.length > 0) return 'type arguments';
  if (typed.typeParameters !== undefined && typed.typeParameters.length > 0) {
    return 'type parameters';
  }
  if (ts.isParameter(node) && node.type !== undefined) return 'parameter type annotations';
  if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && node.type !== undefined) {
    return 'return type annotations';
  }
  return null;
}

/** Statement-level / side-effecting syntax this prototype refuses. */
export function unsafeExpressionReason(node: ts.Node): string | null {
  // The public TS 6 declarations expose the assignment token range rather than
  // the `isAssignmentExpression` helper; the range covers `=` and every compound
  // assignment.
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
    node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
  ) {
    return 'assignments';
  }
  if (ts.isPostfixUnaryExpression(node)) return "'++'/'--' updates";
  if (
    ts.isPrefixUnaryExpression(node) &&
    (node.operator === ts.SyntaxKind.PlusPlusToken ||
      node.operator === ts.SyntaxKind.MinusMinusToken)
  ) {
    return "'++'/'--' updates";
  }
  if (ts.isAwaitExpression(node)) return "'await'";
  if (ts.isYieldExpression(node)) return "'yield'";
  return null;
}

export function parseDiagnostics(source: ts.SourceFile): readonly ts.Diagnostic[] {
  return (source as unknown as { readonly parseDiagnostics: readonly ts.Diagnostic[] })
    .parseDiagnostics;
}

/**
 * The one expression node of `const __oe_check = (\n<source>\n);`, or null when
 * the wrapped source is not exactly one parenthesized initializer. The newlines
 * around the source are deliberate: an authored trailing line comment still
 * parses here, and the artifact self-check refuses it later instead of this
 * parse producing a misleading "invalid expression" for a comment.
 */
export function wrappedExpressionNode(source: ts.SourceFile): ts.Expression | null {
  if (source.statements.length !== 1) return null;
  const statement = source.statements[0]!;
  if (!ts.isVariableStatement(statement)) return null;
  const declarations = statement.declarationList.declarations;
  if (declarations.length !== 1) return null;
  const declaration = declarations[0]!;
  if (!ts.isIdentifier(declaration.name) || declaration.name.text !== '__oe_check') return null;
  const initializer = declaration.initializer;
  if (initializer === undefined || !ts.isParenthesizedExpression(initializer)) return null;
  return initializer.expression;
}

export function createExpressionSource(source: string, scriptKind: ts.ScriptKind): ts.SourceFile {
  return ts.createSourceFile(
    scriptKind === ts.ScriptKind.TSX ? '__oe_leaf_expression.tsx' : '__oe_leaf_expression.ts',
    `const __oe_check = (\n${source}\n);`,
    ts.ScriptTarget.ES2022,
    true,
    scriptKind,
  );
}

/**
 * Parse and screen one authored expression before it is embedded verbatim.
 *
 * `typescript` parsing replaces the old `;`/newline character blacklist: multi
 * line expressions, template literals and regular expressions containing `;`
 * are legal, while statement injection (`;`, a second declarator), TypeScript
 * syntax and assignments/updates/await/yield become coded diagnostics.
 */
export function checkExpression(source: string, span: IrSpan, state: EmitState): string {
  if (source.length === 0) {
    state.diagnostics.push(
      error('OEIR_LEAF_UNSAFE_EXPRESSION', 'expression is empty and cannot be emitted', span),
    );
    return source;
  }

  let parsed = createExpressionSource(source, ts.ScriptKind.TSX);
  let parsedAsTypeScript = false;
  if (parseDiagnostics(parsed).length > 0) {
    // A TSX parse failure plus a clean .ts parse means TS-only syntax (e.g.
    // angle-bracket assertions or a generic arrow). Neither parse succeeding
    // means the source is not a JavaScript expression at all.
    const asTypeScript = createExpressionSource(source, ts.ScriptKind.TS);
    if (parseDiagnostics(asTypeScript).length > 0) {
      const first = parseDiagnostics(parsed)[0]?.messageText;
      state.diagnostics.push(
        error(
          'OEIR_LEAF_INVALID_EXPRESSION',
          `expression '${source}' does not parse as a single JavaScript expression` +
            (first === undefined ? '' : ` (${String(first)})`),
          span,
        ),
      );
      return source;
    }
    parsed = asTypeScript;
    parsedAsTypeScript = true;
  }

  const expression = wrappedExpressionNode(parsed);
  if (expression === null) {
    state.diagnostics.push(
      error(
        'OEIR_LEAF_INVALID_EXPRESSION',
        `expression '${source}' is not a single JavaScript expression (statement injection is ` +
          'refused)',
        span,
      ),
    );
    return source;
  }

  if (parsedAsTypeScript) {
    state.diagnostics.push(
      error(
        'OEIR_LEAF_TS_SYNTAX',
        `expression '${source}' contains TypeScript-only syntax that cannot be emitted as ` +
          'plain JavaScript; the M03 expression frontend that lowers it is absent',
        span,
      ),
    );
    return source;
  }

  let tsSyntax: string | null = null;
  let unsafe: string | null = null;
  const visit = (node: ts.Node): void => {
    if (tsSyntax === null) tsSyntax = tsOnlySyntaxReason(node);
    if (unsafe === null) unsafe = unsafeExpressionReason(node);
    if (tsSyntax !== null && unsafe !== null) return;
    ts.forEachChild(node, visit);
  };
  visit(expression);

  if (tsSyntax !== null) {
    state.diagnostics.push(
      error(
        'OEIR_LEAF_TS_SYNTAX',
        `expression '${source}' contains ${tsSyntax}, which TypeScript erasure would have to ` +
          'remove; the M03 expression frontend is absent',
        span,
      ),
    );
    return source;
  }
  if (unsafe !== null) {
    state.diagnostics.push(
      error(
        'OEIR_LEAF_UNSAFE_EXPRESSION',
        `expression '${source}' contains ${unsafe}; this prototype only embeds pure value ` +
          'expressions',
        span,
      ),
    );
    return source;
  }
  return source;
}

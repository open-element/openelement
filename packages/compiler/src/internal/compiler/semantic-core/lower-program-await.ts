/**
 * The lowering await slice: the full-await operand/argument/refusal helpers for async server components.
 *
 * Split out of `lower-program.ts` (Alpha18 bigpass-l2); every body below is the
 * original lowering class's method text moved verbatim. The methods live in a
 * receiver-typed table that `lower-program-core.ts` installs on the ONE
 * `Lowering` prototype: the server-component lowering walks the JSX tree
 * recursively (element → children → expression child → branch/list → element),
 * so a table keeps the bodies byte-identical while every module stays a DAG
 * leaf that imports only the type of the shared receiver.
 */

import ts from 'typescript';
import { unwrapServerExpression } from './analyze-module.ts';
import { isIdentifier, serverAwaitRefusal } from './lower-program-support.ts';
import { SERVER_HELPERS } from './server-component-admission.ts';
import type { Lowering } from './lower-program-core.ts';

export const awaitMethods = {
  /**
   * Emit one admitted `await` operand. The result is spliced into the
   * generated module, so the grammar is closed: a plain call, literal or
   * `props.<field>` arguments, or a `props.<field>` read. Nothing else.
   */
  serverAwaitExpression(this: Lowering, node: ts.AwaitExpression): string {
    if (!this.server.asyncFunction) {
      this.fail(
        node,
        'OEC9032',
        'await is admitted only inside an async server function component',
      );
    }
    return `await ${this.serverAwaitOperand(unwrapServerExpression(node.expression))}`;
  },

  serverAwaitOperand(this: Lowering, expr: ts.Expression): string {
    const parameter = this.server.parameter;
    if (
      ts.isPropertyAccessExpression(expr) &&
      ts.isIdentifier(expr.expression) &&
      expr.expression.text === parameter &&
      isIdentifier(expr.name.text) &&
      this.fieldNames.has(expr.name.text)
    ) {
      return `${parameter}.${expr.name.text}`;
    }
    if (
      ts.isCallExpression(expr) &&
      expr.questionDotToken === undefined &&
      expr.typeArguments === undefined &&
      ts.isIdentifier(expr.expression) &&
      isIdentifier(expr.expression.text)
    ) {
      const callee = expr.expression.text;
      if (
        callee === 'eval' ||
        (SERVER_HELPERS as readonly string[]).includes(callee) ||
        this.server.components.has(callee)
      ) {
        this.fail(expr, 'OEC9032', serverAwaitRefusal('reservedCallee'));
      }
      const args = expr.arguments.map((argument) => {
        if (ts.isSpreadElement(argument)) {
          this.fail(argument, 'OEC9032', serverAwaitRefusal('operand'));
        }
        return this.serverAwaitArgument(argument);
      });
      return `${callee}(${args.join(', ')})`;
    }
    this.fail(expr, 'OEC9032', serverAwaitRefusal('operand'));
  },

  serverAwaitArgument(this: Lowering, expr: ts.Expression): string {
    const value = unwrapServerExpression(expr);
    if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) {
      return JSON.stringify(value.text);
    }
    if (value.kind === ts.SyntaxKind.TrueKeyword) return 'true';
    if (value.kind === ts.SyntaxKind.FalseKeyword) return 'false';
    if (value.kind === ts.SyntaxKind.NullKeyword) return 'null';
    if (ts.isNumericLiteral(value) && Number.isFinite(Number(value.text))) return value.text;
    const field = this.fieldAccess(value);
    if (field !== null) return `${this.server.parameter}.${field}`;
    this.fail(expr, 'OEC9032', serverAwaitRefusal('operand'));
  },
};

export type AwaitMethods = typeof awaitMethods;

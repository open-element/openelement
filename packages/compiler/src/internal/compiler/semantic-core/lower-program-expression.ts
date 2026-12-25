/** Lower server component children, text sinks and conditional branches. */

import ts from 'typescript';
import { literalValue, primitiveText, unwrapServerExpression } from './analyze-module.ts';
import {
  conditionLiteralAllowed,
  type ProgramCondition,
  type ProgramTreeNode,
} from '@openelement/protocol/part-program';
import {
  CONDITION_TOKEN_OPS,
  pureServerExpressionAnchor,
  serverAwaitRefusal,
  serverLocalRoot,
  type ServerAwaitPosition,
} from './lower-program-support.ts';
import type { Lowering } from './lower-program-core.ts';

// Server constructors evaluate only the selected arm, including nested blocks.
function lowerWhen(
  lowering: Lowering,
  expr: ts.ConditionalExpression,
  near: ts.Node,
  path: number[],
): ProgramTreeNode {
  const test = lowering.parseCondition(expr.condition, near);
  const on = lowering.lowerStaticBranch(expr.whenTrue, near);
  const off = lowering.lowerStaticBranch(expr.whenFalse, near);
  const index = lowering.addPart(
    { k: 'when', signal: test.signal, test, on: [on], off: [off] },
    path,
  );
  return { k: 'part', id: `p${index}`, index };
}

export const expressionMethods = {
  /**
   * Which refused position a child expression's await actually sits in — the
   * M14-1 message contract. The generic child gate sees one expression; the
   * position decides which clause the author reads: an awaited condition test,
   * an awaited static branch, an awaited list mapper, or the operand itself
   * (a larger expression an await is embedded in). No classifier here admits
   * anything; every branch still fails closed with OEC9032.
   */
  refusedAwaitChildPosition(this: Lowering, expr: ts.Expression): ServerAwaitPosition {
    if (ts.isConditionalExpression(expr)) {
      return this.expressionContainsAwait(expr.condition) ? 'condition' : 'staticBranch';
    }
    if (ts.isCallExpression(expr)) {
      const callee = expr.expression;
      return ts.isPropertyAccessExpression(callee) && callee.name.text === 'map'
        ? 'listItem'
        : 'operand';
    }
    return 'operand';
  },

  lowerExpressionChild(
    this: Lowering,
    child: ts.JsxExpression,
    staticOnly: boolean,
    path: number[],
  ): ProgramTreeNode | null {
    if (!child.expression) return null;
    const expr = unwrapServerExpression(child.expression);
    // Server function components: the composition channel is the `children`
    // prop — an UNDECLARED read gets its own fix instead of the generic
    // unsupported-expression rejection; a declared read lowers through the
    // ordinary field path and the code generator emits it raw (compiler-
    // produced final HTML).
    if (
      ts.isPropertyAccessExpression(expr) &&
      ts.isIdentifier(expr.expression) &&
      expr.expression.text === this.server.parameter &&
      expr.name.text === 'children' &&
      !this.fieldNames.has('children')
    ) {
      this.fail(
        child,
        'OEC9032',
        `${this.server.parameter}.children is not declared — add \`children?: string\` to the ` +
          'props type: the JSX children a caller nests compose it as one final-HTML string',
      );
    }
    if (ts.isAwaitExpression(expr)) {
      if (staticOnly) this.fail(child, 'OEC9032', serverAwaitRefusal('staticBranch'));
      return this.serverSlot(this.serverAwaitExpression(expr));
    }
    if (this.expressionContainsAwait(expr)) {
      this.fail(child, 'OEC9032', serverAwaitRefusal(this.refusedAwaitChildPosition(expr)));
    }
    if (serverLocalRoot(expr, this.server.localBindings) !== null) {
      return this.serverSlot(expr.getText(this.sf));
    }
    this.refusePromiseField(expr, child, 'child');
    if (!staticOnly && this.server.projectText?.(expr) === true) {
      return this.serverSlot(expr.getText(this.sf));
    }
    const field = this.fieldAccess(expr);
    if (field) {
      const index = this.addPart({ k: 'text', signal: field }, path);
      return { k: 'part', id: `p${index}`, index };
    }
    const literal = literalValue(expr);
    if (literal !== undefined) {
      const text = primitiveText(literal);
      if (text === null) {
        this.fail(child, 'OEC9013', 'dynamic child literals must be primitive values');
      }
      if (text === '') return null;
      return { k: 'text', value: text ?? '' };
    }
    if (ts.isConditionalExpression(expr)) {
      const pureTextTernary = pureServerExpressionAnchor(expr, {
        parameter: this.server.parameter,
        fieldNames: this.fieldNames,
        localBindings: this.server.localBindings,
        promiseFields: this.server.promiseFields,
        allowNestedProps: true,
      });
      if (pureTextTernary !== null) {
        return this.serverSlot(expr.getText(this.sf));
      }
      return lowerWhen(this, expr, child, path);
    }
    if (ts.isCallExpression(expr)) {
      if (staticOnly) {
        this.fail(
          child,
          'OEC9012',
          'nested list mappings and other calls are unsupported in conditional branch children',
        );
      }
      return this.lowerEach(expr, child, path);
    }
    // Pure server value expressions in text slots (template literals, `??`, `+`, `&&`/`||`, etc.).
    // In project mode, bare nested property chains (`props.item.value`) stay gated by `projectText`
    // above so union-with-object types keep failing closed.
    const isBareNestedProp = ts.isPropertyAccessExpression(expr);
    const pureTextAnchor = pureServerExpressionAnchor(expr, {
      parameter: this.server.parameter,
      fieldNames: this.fieldNames,
      localBindings: this.server.localBindings,
      promiseFields: this.server.promiseFields,
      allowNestedProps: !isBareNestedProp || this.server.projectText === undefined,
    });
    if (pureTextAnchor !== null) {
      return this.serverSlot(expr.getText(this.sf));
    }
    this.fail(
      child,
      'OEC9013',
      `unsupported dynamic expression; use a declared prop (e.g. ${this.server.parameter}.label), ` +
        `a pure expression (\`\${${this.server.parameter}.name}\`, ?:, ??), a conditional JSX block, or ${this.server.parameter}.items.map(...)`,
    );
  },

  parseCondition(this: Lowering, expr: ts.Expression, near: ts.Node): ProgramCondition {
    const condition = unwrapServerExpression(expr);
    // Bare `props.<property>` truthiness and its negation (#1372): the only
    // nullary forms. Everything else must be `props.<prop> <op> <literal>`.
    const bareSignal = this.fieldAccess(condition);
    if (bareSignal) return { signal: bareSignal, op: 'truthy', value: true };
    if (
      ts.isPrefixUnaryExpression(condition) &&
      condition.operator === ts.SyntaxKind.ExclamationToken
    ) {
      const negatedSignal = this.fieldAccess(unwrapServerExpression(condition.operand));
      if (negatedSignal) return { signal: negatedSignal, op: 'truthy', value: false };
    }
    if (ts.isBinaryExpression(condition)) {
      const signal = this.fieldAccess(condition.left);
      const value = literalValue(condition.right);
      const op = CONDITION_TOKEN_OPS[condition.operatorToken.kind];
      if (
        signal &&
        op &&
        value !== undefined &&
        typeof value !== 'object' &&
        conditionLiteralAllowed(op, value)
      ) {
        return { signal, op, value };
      }
    }
    this.fail(
      near,
      'OEC9013',
      'conditional Blocks support a declared prop compared with a numeric literal (>, >=, <, <=), ' +
        'a number/string/boolean equality (===, !==), or a truthiness test such as props.active or !props.active',
    );
  },

  lowerStaticBranch(this: Lowering, expr: ts.Expression, near: ts.Node): ProgramTreeNode {
    const branch = unwrapServerExpression(expr);
    // Server branches emit a lazy JS conditional. An empty text node keeps
    // its single-node shape without a placeholder element in the response.
    if (branch.kind === ts.SyntaxKind.NullKeyword) return { k: 'text', value: '' };
    if (ts.isJsxElement(branch) || ts.isJsxSelfClosingElement(branch)) {
      return this.lowerElement(branch, [0], true);
    }
    if (ts.isConditionalExpression(branch)) return lowerWhen(this, branch, near, [0]);
    if (literalValue(branch) !== undefined) {
      this.fail(
        near,
        'OEC9012',
        'a text-only ternary is not a Block — Blocks swap elements; pass the text as a prop ' +
          'and interpolate it (e.g. {props.label})',
      );
    }
    this.fail(near, 'OEC9012', 'conditional Block branches must each be one JSX element or null');
  },
};

export type ExpressionMethods = typeof expressionMethods;

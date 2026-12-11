/**
 * The lowering expression pass: the dynamic read sinks (text/attribute), when-condition parsing and static branches.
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
import { literalValue, primitiveText, unwrapServerExpression } from './analyze-module.ts';
import {
  conditionLiteralAllowed,
  type ProgramCondition,
  type ProgramTreeNode,
} from '@openelement/protocol/part-program';
import {
  BRANCH_BOUNDARY,
  CONDITION_TOKEN_OPS,
  serverAwaitRefusal,
  serverLocalRoot,
  type ServerAwaitPosition,
} from './lower-program-support.ts';
import type { Lowering } from './lower-program-core.ts';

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
      const id = this.nextElementId();
      this.serverExpressionSlots.set(id, `__t(${this.serverAwaitExpression(expr)})`);
      return this.addElement(id, 'slot', [], []);
    }
    if (this.expressionContainsAwait(expr)) {
      this.fail(child, 'OEC9032', serverAwaitRefusal(this.refusedAwaitChildPosition(expr)));
    }
    if (serverLocalRoot(expr, this.server.localBindings) !== null) {
      const id = this.nextElementId();
      this.serverExpressionSlots.set(id, `__t(${expr.getText(this.sf)})`);
      return this.addElement(id, 'slot', [], []);
    }
    this.refusePromiseField(expr, child, 'child');
    if (!staticOnly && this.server.projectText?.(expr) === true) {
      const id = this.nextElementId();
      this.serverExpressionSlots.set(id, '__t(' + expr.getText(this.sf) + ')');
      return this.addElement(id, 'slot', [], []);
    }
    const field = this.fieldAccess(expr);
    if (field) {
      // Branches admit prop bindings in attributes. Text
      // interpolation is the one binding a branch still cannot carry, so the
      // message names the now-legal attribute spelling (#1614).
      if (staticOnly) {
        this.fail(
          child,
          'OEC9012',
          `${BRANCH_BOUNDARY} — a branch cannot interpolate text; bind the value as an ` +
            `attribute (e.g. data-label={${this.server.parameter}.${field}})`,
        );
      }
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
      if (staticOnly) {
        this.fail(child, 'OEC9012', 'nested Blocks are outside the compiler grammar');
      }
      const test = this.parseCondition(expr.condition, child);
      const on = this.lowerStaticBranch(expr.whenTrue, child);
      const off = this.lowerStaticBranch(expr.whenFalse, child);
      const index = this.addPart(
        { k: 'when', signal: test.signal, test, on: [on], off: [off] },
        path,
      );
      return { k: 'part', id: `p${index}`, index };
    }
    if (ts.isCallExpression(expr)) {
      if (staticOnly) {
        this.fail(child, 'OEC9012', 'nested Blocks are outside the compiler grammar');
      }
      return this.lowerEach(expr, child, path);
    }
    this.fail(
      child,
      'OEC9013',
      'unsupported dynamic expression; use a declared prop (e.g. props.label), a supported condition, or props.items.map(...)',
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
    if (ts.isJsxElement(branch)) {
      return this.lowerElement(
        branch.openingElement.tagName,
        branch.openingElement.attributes,
        [...branch.children],
        // The branch root's address within the branch node list — the same
        // node-list indexing the main template root uses ([0]). Branch sinks
        // derive their runtime/serializer addresses from it, and the branch
        // element locations record the same convention.
        [0],
        branch,
        true,
      );
    }
    if (ts.isJsxSelfClosingElement(branch)) {
      return this.lowerElement(branch.tagName, branch.attributes, [], [0], branch, true);
    }
    // The two near-misses an author (or agent) actually writes get their own
    // nearest-legal-spelling hint (#1614): a nested ternary fails because one
    // Block carries one condition, and a text-only ternary fails because a
    // Block swaps elements, not text. A caller can supply a derived prop.
    if (ts.isConditionalExpression(branch)) {
      this.fail(
        near,
        'OEC9012',
        'nested ternaries are outside the compiler grammar — one condition per Block; derive ' +
          'the decision in the caller and pass it as a boolean prop',
      );
    }
    if (literalValue(branch) !== undefined) {
      this.fail(
        near,
        'OEC9012',
        'a text-only ternary is not a Block — Blocks swap elements; pass the text as a prop ' +
          'and interpolate it (e.g. {props.label})',
      );
    }
    this.fail(
      near,
      'OEC9012',
      'conditional Block branches must be single static JSX elements — each branch is exactly ' +
        'one element (bind its values as attributes, e.g. data-label={props.label})',
    );
  },
};

export type ExpressionMethods = typeof expressionMethods;

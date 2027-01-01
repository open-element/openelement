/** Lower server list mappings and their keyed item templates. */

import { intrinsicTagToken } from './svg-names.ts';
import ts from 'typescript';
import { quoteGeneratedJavaScriptValue as quote } from './codegen-literals.ts';
import { VOID_TAGS } from '@openelement/protocol/part-program';
import {
  isSafeAttributeName,
  literalValue,
  primitiveText,
  unsafeAttributeNameRefusal,
  unwrapServerExpression,
} from './analyze-module.ts';
import type { ProgramTreeNode } from '@openelement/protocol/part-program';
import {
  cleanJsxText,
  hasMeaningfulJsxChild,
  isIdentifier,
  serverAwaitRefusal,
  serverEventHandlerRefusal,
} from './lower-program-support.ts';
import type { Lowering } from './lower-program-core.ts';

function isRowField(expr: ts.Expression, param: string): expr is ts.PropertyAccessExpression {
  return (
    ts.isPropertyAccessExpression(expr) &&
    ts.isIdentifier(expr.expression) &&
    expr.expression.text === param &&
    isIdentifier(expr.name.text)
  );
}

// Rebuild only row reads and scalar operators so renaming the mapper's
// parameter to item cannot capture another binding or change a string literal.
function rowText(node: ts.Expression, param: string, fields: Set<string>): string | undefined {
  const expr = unwrapServerExpression(node);
  if (isRowField(expr, param)) {
    fields.add(expr.name.text);
    return (expr.questionDotToken ? 'item?.' : 'item.') + expr.name.text;
  }
  const literal = literalValue(expr);
  if (literal !== undefined && (literal === null || typeof literal !== 'object'))
    return quote(literal);
  const read = (value: ts.Expression) => rowText(value, param, fields);
  if (ts.isConditionalExpression(expr)) {
    const test = read(expr.condition),
      yes = read(expr.whenTrue),
      no = read(expr.whenFalse);
    if (test && yes && no) return `(${test} ? ${yes} : ${no})`;
  }
  if (ts.isBinaryExpression(expr)) {
    const op = ts.tokenToString(expr.operatorToken.kind);
    if (op !== '+' && op !== '??' && op !== '===' && op !== '!==') return;
    const left = read(expr.left),
      right = read(expr.right);
    if (left && right) return `(${left} ${op} ${right})`;
  }
}

function lowerItemChild(
  lowering: Lowering,
  node: ts.Expression,
  param: string,
  fields: Set<string>,
  path: number[] = [],
): ProgramTreeNode {
  const expr = unwrapServerExpression(node);
  if (
    ts.isCallExpression(expr) &&
    ts.isPropertyAccessExpression(expr.expression) &&
    expr.expression.name.text === 'map'
  ) {
    return lowering.lowerEach(expr, node, path, { param, fields });
  }
  if (ts.isJsxElement(expr) || ts.isJsxSelfClosingElement(expr)) {
    return lowering.lowerItemElement(expr, param, fields);
  }
  if (isRowField(expr, param) && !expr.questionDotToken) {
    fields.add(expr.name.text);
    return { k: 'ival', field: expr.name.text };
  }
  if (ts.isConditionalExpression(expr)) {
    const test = rowText(expr.condition, param, fields);
    if (test)
      return lowering.serverSlot({
        test,
        on: lowerItemChild(lowering, expr.whenTrue, param, fields, path),
        off: lowerItemChild(lowering, expr.whenFalse, param, fields, path),
      });
  }
  const text = rowText(expr, param, fields);
  if (text) return lowering.serverSlot(text);
  return lowering.fail(
    node,
    'OEC9013',
    `item text can use ${param}.<field> and primitive literals, combined with +, ??, ===, !== or a ternary expression`,
  );
}

export const listMethods = {
  lowerEach(
    this: Lowering,
    expr: ts.CallExpression,
    near: ts.Node,
    path: number[],
    rowContext?: { readonly param: string; readonly fields: Set<string> },
  ): ProgramTreeNode {
    const callee = expr.expression;
    if (
      !ts.isPropertyAccessExpression(callee) ||
      callee.name.text !== 'map' ||
      expr.arguments.length !== 1
    ) {
      this.fail(
        near,
        'OEC9013',
        'list Blocks require a prop array, e.g. props.items.map(item => <li key={item.id}>{item.label}</li>)',
      );
    }
    let signal = this.fieldAccess(callee.expression);
    let nestedReceiver: string | undefined;
    if (signal === null && rowContext !== undefined) {
      const receiver = unwrapServerExpression(callee.expression);
      if (isRowField(receiver, rowContext.param) && !receiver.questionDotToken) {
        rowContext.fields.add(receiver.name.text);
        signal = receiver.name.text;
        nestedReceiver = `item.${receiver.name.text}`;
      }
    }
    if (!signal)
      this.fail(near, 'OEC9013', 'list Blocks must map over a declared prop, e.g. props.items');
    const arrow = expr.arguments[0];
    if (
      !ts.isArrowFunction(arrow) ||
      arrow.parameters.length !== 1 ||
      !ts.isIdentifier(arrow.parameters[0].name) ||
      arrow.parameters[0].initializer ||
      arrow.parameters[0].dotDotDotToken ||
      arrow.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword)
    ) {
      this.fail(
        arrow,
        'OEC9013',
        'list mapper must be a synchronous arrow with one named parameter and no default or rest binding',
      );
    }
    const body = ts.isBlock(arrow.body) ? arrow.body : unwrapServerExpression(arrow.body);
    if (!ts.isJsxElement(body) && !ts.isJsxSelfClosingElement(body)) {
      this.fail(near, 'OEC9013', 'list Block mapper must return one JSX element');
    }
    const param = arrow.parameters[0].name.text;
    const { attributes } = ts.isJsxElement(body) ? body.openingElement : body;
    let key: string | null = null;
    for (const prop of attributes.properties) {
      if (!ts.isJsxAttribute(prop)) {
        this.fail(
          prop,
          'OEC9011',
          'list Block items do not support spread attributes — write each attribute ' +
            'explicitly (a literal or {<item>.<field>})',
        );
      }
      if (prop.name.getText(this.sf) !== 'key') continue;
      if (key !== null) this.fail(prop, 'OEC9014', 'list Block items may declare key only once');
      if (
        !prop.initializer ||
        !ts.isJsxExpression(prop.initializer) ||
        !prop.initializer.expression
      ) {
        this.fail(prop, 'OEC9014', 'key must be key={<item>.<field>}');
      }
      const keyExpr = unwrapServerExpression(prop.initializer.expression);
      if (!isRowField(keyExpr, param)) {
        this.fail(prop, 'OEC9014', `key must reference ${param}.<field>`);
      }
      key = keyExpr.name.text;
    }
    if (!key) this.fail(body, 'OEC9014', 'list Block items require key={<item>.<field>}');

    const itemFields = new Set<string>();
    const item = this.lowerItemElement(body, param, itemFields, true, path);
    if (itemFields.size === 0) {
      this.fail(
        body,
        'OEC9013',
        'list Block items must bind at least one {<item>.<field>} value or attribute slot',
      );
    }
    const index = this.addPart(
      {
        k: 'each',
        signal: signal!,
        key: key!,
        // Single-field templates keep the Block-level field restatement;
        // multi-field templates omit it — every ival/iattrs slot owns its own.
        ...(itemFields.size === 1 ? { field: itemFields.values().next().value } : {}),
        item: [item],
      },
      path,
    );
    const receiver = unwrapServerExpression(callee.expression);
    const props = ts.isPropertyAccessExpression(receiver) && !!receiver.questionDotToken;
    if (props || callee.questionDotToken || expr.questionDotToken) {
      (this.optionalListCalls ??= new Map()).set(index, {
        props,
        grouped: props && receiver !== callee.expression,
        array: !!callee.questionDotToken,
        method: !!expr.questionDotToken,
      });
    }
    if (nestedReceiver !== undefined) {
      this.serverListReceivers.set(index, nestedReceiver);
    }
    return { k: 'part', id: `p${index}`, index };
  },

  lowerItemElement(
    this: Lowering,
    element: ts.JsxElement | ts.JsxSelfClosingElement,
    param: string,
    itemFields: Set<string>,
    allowKey = false,
    path: number[] = [],
  ): ProgramTreeNode {
    const { tagName, attributes } = ts.isJsxElement(element) ? element.openingElement : element;
    const tag = intrinsicTagToken(tagName.getText(this.sf));
    const { elementId, isCustomHost } = this.admitElement(tagName, tag, true);
    const attrs: Array<[string, string]> = [];
    const iattrs: Array<[string, string]> = [];
    const attributeNames = new Set<string>();
    for (const prop of attributes.properties) {
      if (!ts.isJsxAttribute(prop)) {
        this.fail(
          prop,
          'OEC9011',
          'spread attributes are not supported in item templates — write each attribute ' +
            'explicitly (a literal or {<item>.<field>})',
        );
      }
      const name = this.normalizeAttributeName(prop.name.getText(this.sf));
      if (name === 'key') {
        if (!allowKey) {
          this.fail(prop, 'OEC9011', 'key is only supported on the list Block item root');
        }
        continue;
      }
      // Dynamic handlers get their own server-only diagnostic below.
      const value =
        prop.initializer && ts.isJsxExpression(prop.initializer)
          ? prop.initializer.expression
          : undefined;
      const isItemEvent = value !== undefined && /^on[A-Z]/.test(name);
      if (!isSafeAttributeName(name) && !isItemEvent) {
        this.fail(prop, 'OEC9011', unsafeAttributeNameRefusal(name));
      }
      if (this.lowerStaticAttribute(prop, name, attributeNames, attrs)) continue;
      if (isItemEvent) this.fail(prop, 'OEC9031', serverEventHandlerRefusal(name));
      const expr = value ? unwrapServerExpression(value) : undefined;
      if (expr && isRowField(expr, param)) {
        itemFields.add(expr.name.text);
        const binding: [string, string] = [name, expr.name.text];
        if (expr.questionDotToken) (this.optionalItemAttributes ??= new Set()).add(binding);
        iattrs.push(binding);
        continue;
      }
      const literal = expr && literalValue(expr);
      if (literal === undefined) {
        this.fail(
          prop,
          'OEC9011',
          `item template attribute "${name}" must be a static literal or {${param}.<field>}`,
        );
      }
      const text = primitiveText(literal);
      if (text === null) {
        this.fail(
          prop,
          'OEC9011',
          'item template attributes must use primitive literals — use a string, number or ' +
            `boolean literal, or bind {${param}.<field>}`,
        );
      }
      if (literal === false || literal === null) continue;
      attrs.push([name, literal === true ? '' : (text ?? '')]);
      if (name === 'class' && literal !== true && text !== null) this.collectClassCandidates(text);
    }
    const children: ProgramTreeNode[] = [];
    const rawChildren = ts.isJsxElement(element) ? element.children : [];
    if (VOID_TAGS.has(tag)) {
      const child = rawChildren.find(hasMeaningfulJsxChild);
      if (child) this.fail(child, 'OEC9013', `void element <${tag}> may not have children`);
    }
    if (isCustomHost && rawChildren.some(hasMeaningfulJsxChild)) {
      this.fail(
        element,
        'OEC9017',
        `custom-element host <${tag}> may not have children in the compiler grammar (slots are unsupported)`,
      );
    }
    for (const child of rawChildren) {
      if (ts.isJsxText(child)) {
        const text = cleanJsxText(child.text);
        if (text !== '') children.push({ k: 'text', value: text });
        continue;
      }
      if (ts.isJsxExpression(child) && child.expression) {
        const expr = unwrapServerExpression(child.expression);
        if (this.expressionContainsAwait(expr)) {
          this.fail(child, 'OEC9032', serverAwaitRefusal('listItem'));
        }
        children.push(lowerItemChild(this, expr, param, itemFields, path));
        continue;
      }
      if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child)) {
        children.push(this.lowerItemElement(child, param, itemFields, false, path));
        continue;
      }
      this.fail(
        child,
        'OEC9013',
        'item templates support static text, item values and intrinsic elements',
      );
    }
    return this.addElement(elementId, tag, attrs, children, iattrs);
  },
};

export type ListMethods = typeof listMethods;

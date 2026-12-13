/**
 * The lowering list pass: keyed/unkeyed each blocks and their item templates.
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
import { quoteGeneratedJavaScriptValue as quote } from './codegen-literals.ts';
import { forbiddenSinkReason } from '@openelement/protocol/forbidden-sinks';
import { VOID_TAGS } from '@openelement/protocol/part-program';
import {
  isSafeAttributeName,
  literalValue,
  primitiveText,
  unsafeAttributeNameRefusal,
  unwrapServerExpression,
} from './analyze-module.ts';
import type { ProgramTreeNode } from '@openelement/protocol/part-program';
import { isCustomElementTag, isIntrinsicElementTag } from './module-analysis.ts';
import {
  cleanJsxText,
  hasMeaningfulJsxChild,
  isIdentifier,
  serverAwaitRefusal,
  serverEventHandlerRefusal,
} from './lower-program-support.ts';
import type { Lowering } from './lower-program-core.ts';

// Rebuild only row reads and scalar operators so renaming the mapper's
// parameter to item cannot capture another binding or change a string literal.
function rowText(node: ts.Expression, param: string, fields: string[]): string | undefined {
  const expr = unwrapServerExpression(node);
  if (
    ts.isPropertyAccessExpression(expr) &&
    ts.isIdentifier(expr.expression) &&
    expr.expression.text === param &&
    isIdentifier(expr.name.text)
  ) {
    fields.push(expr.name.text);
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

export const listMethods = {
  lowerEach(
    this: Lowering,
    expr: ts.CallExpression,
    near: ts.Node,
    path: number[],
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
    const signal = this.fieldAccess(callee.expression);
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
    if (ts.isBlock(arrow.body)) {
      this.fail(near, 'OEC9013', 'list Block mapper must return one JSX element');
    }
    const body = unwrapServerExpression(arrow.body);
    if (!ts.isJsxElement(body) && !ts.isJsxSelfClosingElement(body)) {
      this.fail(near, 'OEC9013', 'list Block mapper must return one JSX element');
    }
    const param = arrow.parameters[0].name.text;
    const attributes = ts.isJsxElement(body) ? body.openingElement.attributes : body.attributes;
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
      if (
        ts.isPropertyAccessExpression(keyExpr) &&
        ts.isIdentifier(keyExpr.expression) &&
        keyExpr.expression.text === param &&
        isIdentifier(keyExpr.name.text)
      ) {
        key = keyExpr.name.text;
      } else {
        this.fail(prop, 'OEC9014', `key must reference ${param}.<field>`);
      }
    }
    if (!key) this.fail(body, 'OEC9014', 'list Block items require key={<item>.<field>}');

    const itemFields: string[] = [];
    const item = this.lowerItemElement(body, param, itemFields, true);
    const uniqueFields = [...new Set(itemFields)];
    if (uniqueFields.length === 0) {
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
        ...(uniqueFields.length === 1 ? { field: uniqueFields[0] } : {}),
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
    return { k: 'part', id: `p${index}`, index };
  },

  lowerItemElement(
    this: Lowering,
    element: ts.JsxElement | ts.JsxSelfClosingElement,
    param: string,
    itemFields: string[],
    allowKey = false,
  ): ProgramTreeNode {
    const tagName = ts.isJsxElement(element) ? element.openingElement.tagName : element.tagName;
    const attributes = ts.isJsxElement(element)
      ? element.openingElement.attributes
      : element.attributes;
    const tag = tagName.getText(this.sf);
    // alpha.8: item templates may nest custom-element hosts (e.g. an island
    // per row) as empty static shells — static literal attributes only, no
    // children (slots are outside grammar v1). The server serializer emits
    // them verbatim and the client instantiates them per item.
    const isCustomHost = isCustomElementTag(tag);
    if (!isIntrinsicElementTag(tag) && !isCustomHost) {
      this.fail(
        tagName,
        'OEC9010',
        'list Block item must be an intrinsic lowercase element or a custom-element host — ' +
          'compose by tag name, not class values',
      );
    }
    const itemTagReason = forbiddenSinkReason('tag', tag);
    if (itemTagReason !== null) this.fail(tagName, 'OEC9010', itemTagReason);
    const elementId = this.nextElementId();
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
      // Event-handler attributes (`on<event>={...}`) are not wire attributes —
      // they lower to ItemEventBinding entries below, so they take the same
      // exemption from the attribute-name safety check the fixed-element
      // path grants dynamic events.
      const isItemEvent =
        /^on[A-Z]/.test(name) &&
        prop.initializer !== undefined &&
        ts.isJsxExpression(prop.initializer) &&
        prop.initializer.expression !== undefined;
      if (!isSafeAttributeName(name) && !isItemEvent) {
        this.fail(prop, 'OEC9011', unsafeAttributeNameRefusal(name));
      }
      const attributeKey = name.toLowerCase();
      if (attributeNames.has(attributeKey)) {
        this.fail(
          prop,
          'OEC9011',
          `duplicate attribute "${name}" is unsupported — remove one; an element admits each ` +
            'attribute once',
        );
      }
      attributeNames.add(attributeKey);
      if (!prop.initializer) {
        attrs.push([name, '']);
        continue;
      }
      if (ts.isStringLiteral(prop.initializer)) {
        attrs.push([name, prop.initializer.text]);
        if (name === 'class') this.collectClassCandidates(prop.initializer.text);
        continue;
      }
      if (!ts.isJsxExpression(prop.initializer) || !prop.initializer.expression) {
        this.fail(
          prop,
          'OEC9011',
          `item template attribute "${name}" must be a static literal or {${param}.<field>}`,
        );
      }
      if (/^on[A-Z]/.test(name)) {
        this.fail(prop, 'OEC9031', serverEventHandlerRefusal(name));
      }
      // alpha.8: per-item attribute slots — `name={item.<field>}` resolves from
      // the current item at mount/claim (true emits a bare attribute, falsy
      // omits it, anything else serializes with String()).
      const attrExpr = unwrapServerExpression(prop.initializer.expression);
      if (
        ts.isPropertyAccessExpression(attrExpr) &&
        ts.isIdentifier(attrExpr.expression) &&
        attrExpr.expression.text === param &&
        isIdentifier(attrExpr.name.text)
      ) {
        itemFields.push(attrExpr.name.text);
        const binding: [string, string] = [name, attrExpr.name.text];
        if (attrExpr.questionDotToken) (this.optionalItemAttributes ??= new Set()).add(binding);
        iattrs.push(binding);
        continue;
      }
      const literal = literalValue(prop.initializer.expression);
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
    const rawChildren = ts.isJsxElement(element) ? [...element.children] : [];
    if (VOID_TAGS.has(tag)) {
      const child = rawChildren.find((candidate) => hasMeaningfulJsxChild(candidate));
      if (child) this.fail(child, 'OEC9013', `void element <${tag}> may not have children`);
    }
    if (isCustomHost && rawChildren.some((child) => hasMeaningfulJsxChild(child))) {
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
        if (
          ts.isPropertyAccessExpression(expr) &&
          !expr.questionDotToken &&
          ts.isIdentifier(expr.expression) &&
          expr.expression.text === param &&
          isIdentifier(expr.name.text)
        ) {
          itemFields.push(expr.name.text);
          children.push({ k: 'ival', field: expr.name.text });
          continue;
        }
        const text = rowText(expr, param, itemFields);
        if (text) {
          const id = this.nextElementId();
          this.serverExpressionSlots.set(id, `__t(${text})`);
          children.push(this.addElement(id, 'slot', [], []));
          continue;
        }
        this.fail(
          child,
          'OEC9013',
          `item text can use ${param}.<field> and primitive literals, combined with +, ??, ===, !== or a ternary expression`,
        );
      }
      if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child)) {
        children.push(this.lowerItemElement(child, param, itemFields));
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

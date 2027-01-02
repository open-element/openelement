import { OpenElementError } from '@openelement/protocol/errors';
import type { CompilerDiagnostic } from '@openelement/protocol/errors';
import {
  URL_SINK_ATTRIBUTES,
  VOID_TAGS,
  escapeAttr,
  escapeHtml,
  isSafeAttributeName,
  isUnsafeUrlValue,
} from '@openelement/protocol/security';
import {
  isEventHandlerName,
  jsxAttrName,
  jsxTagName,
  nodeField,
  offsetToLocation,
  unwrapExpression,
  walkAst,
} from './parse.ts';
import type {
  AstNode,
  CallExpressionNode,
  FunctionNode,
  JSXAttributeNode,
  JSXElementNode,
  JSXOpeningElementNode,
  LiteralNode,
  TemplateLiteralNode,
} from './parse.ts';
import type { AnalyzedComponent } from './liveness.ts';

export type IrAttr =
  | { kind: 'static'; name: string; value: string | number | boolean; node: AstNode }
  | { kind: 'dynamic'; name: string; expr: AstNode; node: AstNode }
  | { kind: 'event'; name: string; event: string; expr: AstNode; node: AstNode }
  | { kind: 'ref'; expr: AstNode; node: AstNode }
  | { kind: 'innerHTML'; staticValue: string | null; expr: AstNode | null; node: AstNode }
  | { kind: 'spread'; expr: AstNode; node: AstNode };

export interface IrElement {
  readonly kind: 'element';
  readonly tag: string;
  readonly isComponent: boolean;
  readonly attrs: readonly IrAttr[];
  readonly children: readonly IrNode[];
  readonly node: AstNode;
}
export type IrText = { kind: 'text'; value: string };
export type IrTextExpr = { kind: 'text-expr'; expr: AstNode; node: AstNode };
export type IrSeparator = { kind: 'sep' };
export type IrCond = {
  kind: 'cond';
  test: AstNode;
  consequent: readonly IrNode[];
  alternate: readonly IrNode[];
  node: AstNode;
};
export type IrList = {
  kind: 'list';
  collectionExpr: AstNode;
  itemName: string;
  indexName: string | null;
  keyExpr: AstNode | null;
  body: readonly IrNode[];
  setupStatements: readonly AstNode[];
  node: AstNode;
};
export type IrNode = IrElement | IrText | IrTextExpr | IrSeparator | IrCond | IrList;

export type LoweringContext = { source: string; filePath: string };

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

export function isComponentTag(tag: string): boolean {
  const code = tag.charCodeAt(0);
  return code >= 65 && code <= 90;
}

function fail(
  code: string,
  message: string,
  ctx: LoweringContext,
  node: AstNode,
  reason?: string,
  fix?: string,
): never {
  throw new OpenElementError(code, message, {
    loc: offsetToLocation(ctx.source, node.start, ctx.filePath),
    reason,
    fix,
  });
}

function findJsxAttr(opening: JSXOpeningElementNode, name: string): JSXAttributeNode | null {
  for (const attribute of opening.attributes) {
    if (attribute.type === 'JSXAttribute' && jsxAttrName(attribute as JSXAttributeNode) === name) {
      return attribute as JSXAttributeNode;
    }
  }
  return null;
}

function cleanJsxText(raw: string): string {
  if (raw.length === 0) return '';
  const lines = raw.replace(/\t/g, ' ').split(/\r\n|\n|\r/);
  let lastNonEmpty = 0;
  for (let i = 0; i < lines.length; i++) {
    if ((lines[i] ?? '').trim().length > 0) lastNonEmpty = i;
  }
  let out = '';
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i] ?? '';
    if (i !== 0) {
      let start = 0;
      while (start < line.length && line.charCodeAt(start) === 32) start++;
      line = line.slice(start);
    }
    if (i !== lines.length - 1) {
      let end = line.length;
      while (end > 0 && line.charCodeAt(end - 1) === 32) end--;
      line = line.slice(0, end);
    }
    if (line.length > 0) out += i === lastNonEmpty ? line : `${line} `;
  }
  return out;
}

function staticTextOf(expr: AstNode): string | null {
  const unwrapped = unwrapExpression(expr);
  if (unwrapped.type === 'Literal') {
    const value = (unwrapped as LiteralNode).value;
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'bigint') return String(value);
    return null;
  }
  if (unwrapped.type === 'TemplateLiteral') {
    const template = unwrapped as TemplateLiteralNode;
    if (template.expressions.length === 0) {
      const quasi = template.quasis[0];
      return quasi?.value.cooked ?? quasi?.value.raw ?? '';
    }
  }
  return null;
}

function isEmptyExpression(expr: AstNode): boolean {
  const unwrapped = unwrapExpression(expr);
  if (unwrapped.type === 'Literal') {
    const value = (unwrapped as LiteralNode).value;
    return value === null || value === false || value === undefined;
  }
  return unwrapped.type === 'Identifier' && nodeField<string>(unwrapped, 'name') === 'undefined';
}

function containsJsx(node: AstNode | null | undefined): boolean {
  if (!node) return false;
  let found = false;
  walkAst(node, (current) => {
    if (!found && (current.type === 'JSXElement' || current.type === 'JSXFragment')) found = true;
  });
  return found;
}

function scanForbiddenKeys(node: AstNode | null | undefined, ctx: LoweringContext): void {
  if (!node) return;
  walkAst(node, (current) => {
    if (current.type !== 'ObjectExpression') return;
    for (const property of nodeField<readonly AstNode[]>(current, 'properties') ?? []) {
      if (property.type !== 'Property') continue;
      const computed = nodeField<boolean>(property, 'computed') === true;
      const key = nodeField<AstNode>(property, 'key');
      let name = '';
      if (computed) {
        const staticName = key ? staticTextOf(key) : null;
        if (staticName !== null) name = staticName;
      } else if (key?.type === 'Identifier') {
        name = nodeField<string>(key, 'name') ?? '';
      } else if (key?.type === 'Literal') {
        name = String(nodeField<string | number>(key, 'value') ?? '');
      } else if (key?.type === 'TemplateLiteral') {
        name = staticTextOf(key) ?? '';
      }
      if (name && FORBIDDEN_KEYS.has(name)) {
        fail(
          'OEC9011',
          `Forbidden prop key "${name}" is not allowed in component props.`,
          ctx,
          property,
          'Prototype-polluting keys are rejected before server rendering.',
          'Use a safe property name.',
        );
      }
    }
  });
}

function readMapCall(expr: AstNode): { collection: AstNode; callback: FunctionNode } | null {
  if (expr.type !== 'CallExpression') return null;
  const call = expr as CallExpressionNode;
  if (call.callee.type !== 'MemberExpression') return null;
  const property = nodeField<AstNode>(call.callee, 'property');
  const computed = nodeField<boolean>(call.callee, 'computed') === true;
  const methodName =
    property?.type === 'Identifier' && !computed
      ? nodeField<string>(property, 'name')
      : property?.type === 'Literal' && computed
        ? String(nodeField<string | number>(property, 'value') ?? '')
        : '';
  if (methodName !== 'map') return null;
  const collection = nodeField<AstNode>(call.callee, 'object');
  const callback = call.arguments[0];
  if (
    !collection ||
    !callback ||
    (callback.type !== 'ArrowFunctionExpression' && callback.type !== 'FunctionExpression')
  ) {
    return null;
  }
  return { collection, callback: callback as FunctionNode };
}

function callbackBody(callback: FunctionNode): {
  setupStatements: readonly AstNode[];
  bodyExpression: AstNode;
} {
  if (callback.body.type !== 'BlockStatement') {
    return { setupStatements: [], bodyExpression: callback.body };
  }
  const statements = nodeField<readonly AstNode[]>(callback.body, 'body') ?? [];
  for (let i = statements.length - 1; i >= 0; i--) {
    const statement = statements[i];
    if (statement?.type === 'ReturnStatement') {
      const argument = nodeField<AstNode | null>(statement, 'argument');
      if (argument) return { setupStatements: statements.slice(0, i), bodyExpression: argument };
    }
  }
  return { setupStatements: statements, bodyExpression: callback.body };
}

function paramName(param: AstNode | undefined): string | null {
  if (!param) return null;
  if (param.type === 'Identifier') return nodeField<string>(param, 'name') ?? null;
  if (param.type === 'AssignmentPattern') {
    const left = nodeField<AstNode>(param, 'left');
    if (left?.type === 'Identifier') return nodeField<string>(left, 'name') ?? null;
  }
  return null;
}

function findKeyExpression(expr: AstNode | null | undefined): AstNode | null {
  if (!expr) return null;
  const unwrapped = unwrapExpression(expr);
  if (unwrapped.type === 'JSXElement') {
    const opening = nodeField<JSXOpeningElementNode>(unwrapped, 'openingElement');
    const keyAttr = opening ? findJsxAttr(opening, 'key') : null;
    if (keyAttr?.value?.type === 'JSXExpressionContainer') {
      const inner = nodeField<AstNode>(keyAttr.value, 'expression');
      if (inner && inner.type !== 'JSXEmptyExpression') return inner;
    } else if (keyAttr?.value?.type === 'Literal') {
      return keyAttr.value;
    }
    return null;
  }
  if (unwrapped.type === 'JSXFragment') {
    for (const child of nodeField<readonly AstNode[]>(unwrapped, 'children') ?? []) {
      const key = findKeyExpression(child);
      if (key) return key;
    }
    return null;
  }
  if (unwrapped.type === 'ConditionalExpression') {
    return (
      findKeyExpression(nodeField<AstNode>(unwrapped, 'consequent')) ??
      findKeyExpression(nodeField<AstNode>(unwrapped, 'alternate'))
    );
  }
  if (unwrapped.type === 'LogicalExpression' && nodeField<string>(unwrapped, 'operator') === '&&') {
    return findKeyExpression(nodeField<AstNode>(unwrapped, 'right'));
  }
  return null;
}

class Lowerer {
  private readonly ctx: LoweringContext;
  constructor(ctx: LoweringContext) {
    this.ctx = ctx;
  }
  lowerElement(element: JSXElementNode): IrElement {
    const tag = jsxTagName(element.openingElement.name);
    if (!tag) fail('OEC9017', 'JSX element has an empty tag name.', this.ctx, element);
    return {
      kind: 'element',
      tag,
      isComponent: isComponentTag(tag),
      attrs: this.lowerAttrs(element.openingElement),
      children: this.lowerChildren(element.children),
      node: element,
    };
  }
  private readAttrExpr(attr: JSXAttributeNode): AstNode | null {
    const value = attr.value;
    if (!value) return null;
    if (value.type === 'JSXExpressionContainer') {
      const inner = nodeField<AstNode>(value, 'expression');
      return inner && inner.type !== 'JSXEmptyExpression' ? inner : null;
    }
    return value.type === 'Literal' || value.type === 'TemplateLiteral' ? value : null;
  }
  private lowerAttrs(opening: JSXOpeningElementNode): IrAttr[] {
    const attrs: IrAttr[] = [];
    for (const attribute of opening.attributes) {
      if (attribute.type === 'JSXSpreadAttribute') {
        const expr = nodeField<AstNode>(attribute, 'argument');
        if (!expr) continue;
        scanForbiddenKeys(expr, this.ctx);
        attrs.push({ kind: 'spread', expr, node: attribute });
        continue;
      }
      if (attribute.type !== 'JSXAttribute') continue;
      const attr = attribute as JSXAttributeNode;
      const rawName = jsxAttrName(attr);
      if (!rawName) continue;
      if (FORBIDDEN_KEYS.has(rawName)) {
        fail(
          'OEC9011',
          `Forbidden prop key "${rawName}" is not allowed.`,
          this.ctx,
          attr,
          'Prototype-polluting keys are rejected.',
          'Use a safe property name.',
        );
      }
      if (isEventHandlerName(rawName)) {
        const expr = this.readAttrExpr(attr);
        if (!expr) continue;
        scanForbiddenKeys(expr, this.ctx);
        attrs.push({
          kind: 'event',
          name: rawName,
          event: rawName.slice(2).toLowerCase(),
          expr,
          node: attr,
        });
        continue;
      }
      if (rawName === 'ref') {
        const expr = this.readAttrExpr(attr);
        if (!expr) continue;
        scanForbiddenKeys(expr, this.ctx);
        attrs.push({ kind: 'ref', expr, node: attr });
        continue;
      }
      if (rawName === 'trustedHtml') continue;
      if (rawName === 'key') continue;
      const name = rawName === 'className' ? 'class' : rawName === 'htmlFor' ? 'for' : rawName;
      const parsed = this.readAttrValue(attr);
      if (parsed === null) continue;
      if (name === 'innerHTML') {
        if (parsed.isStatic) {
          attrs.push({
            kind: 'innerHTML',
            staticValue: String(parsed.staticValue),
            expr: null,
            node: attr,
          });
        } else {
          scanForbiddenKeys(parsed.expr, this.ctx);
          attrs.push({ kind: 'innerHTML', staticValue: null, expr: parsed.expr, node: attr });
        }
        continue;
      }
      if (!isSafeAttributeName(name)) {
        fail(
          'OE_UNSAFE_ATTR_NAME',
          `Unsafe attribute name "${name}".`,
          this.ctx,
          attr,
          'Event handler attributes, srcdoc and raw HTML attributes are rejected at compile time.',
          'Use a safe attribute name or bind a trusted HTML value.',
        );
      }
      if (parsed.isStatic) {
        if (
          typeof parsed.staticValue === 'string' &&
          URL_SINK_ATTRIBUTES.has(name.toLowerCase()) &&
          isUnsafeUrlValue(parsed.staticValue)
        ) {
          fail(
            'OE_UNSAFE_URL_SINK',
            `Unsafe static URL in "${name}".`,
            this.ctx,
            attr,
            'Unsafe URL schemes are rejected at compile time.',
            'Use a safe URL scheme.',
          );
        }
        attrs.push({ kind: 'static', name, value: parsed.staticValue, node: attr });
      } else {
        scanForbiddenKeys(parsed.expr, this.ctx);
        attrs.push({ kind: 'dynamic', name, expr: parsed.expr, node: attr });
      }
    }
    return attrs;
  }
  private readAttrValue(
    attr: JSXAttributeNode,
  ):
    | { isStatic: true; staticValue: string | number | boolean }
    | { isStatic: false; expr: AstNode }
    | null {
    const value = attr.value;
    if (!value) return { isStatic: true, staticValue: true };
    if (value.type === 'Literal') {
      const literal = (value as LiteralNode).value;
      return typeof literal === 'string' ||
        typeof literal === 'number' ||
        typeof literal === 'boolean'
        ? { isStatic: true, staticValue: literal }
        : null;
    }
    if (value.type === 'TemplateLiteral') {
      const text = staticTextOf(value);
      return text !== null
        ? { isStatic: true, staticValue: text }
        : { isStatic: false, expr: value };
    }
    if (value.type !== 'JSXExpressionContainer') return null;
    const expression = nodeField<AstNode>(value, 'expression');
    if (!expression || expression.type === 'JSXEmptyExpression') return null;
    const unwrapped = unwrapExpression(expression);
    if (unwrapped.type === 'Literal') {
      const literal = (unwrapped as LiteralNode).value;
      if (
        typeof literal === 'string' ||
        typeof literal === 'number' ||
        typeof literal === 'boolean'
      ) {
        return { isStatic: true, staticValue: literal };
      }
      return literal === null || literal === undefined
        ? null
        : { isStatic: false, expr: unwrapped };
    }
    const text = staticTextOf(unwrapped);
    return text !== null
      ? { isStatic: true, staticValue: text }
      : { isStatic: false, expr: unwrapped };
  }
  lowerChildren(children: readonly AstNode[]): IrNode[] {
    type Atom =
      | { kind: 'static'; value: string }
      | { kind: 'dynamic'; expr: AstNode; node: AstNode }
      | { kind: 'node'; node: IrNode };
    const raw: Atom[] = [];
    for (const child of children) {
      if (child.type === 'JSXText') {
        const value = cleanJsxText(nodeField<string>(child, 'value') ?? '');
        if (value.length > 0) raw.push({ kind: 'static', value });
      } else if (child.type === 'JSXExpressionContainer') {
        const expression = nodeField<AstNode>(child, 'expression');
        if (!expression || expression.type === 'JSXEmptyExpression') continue;
        scanForbiddenKeys(expression, this.ctx);
        for (const node of this.lowerExpression(expression)) {
          if (node.kind === 'text') {
            if (node.value.length > 0) raw.push({ kind: 'static', value: node.value });
          } else if (node.kind === 'text-expr') {
            raw.push({ kind: 'dynamic', expr: node.expr, node: node.node });
          } else {
            raw.push({ kind: 'node', node });
          }
        }
      } else if (child.type === 'JSXElement') {
        raw.push({ kind: 'node', node: this.lowerElement(child as JSXElementNode) });
      } else if (child.type === 'JSXFragment') {
        for (const node of this.lowerChildren(
          nodeField<readonly AstNode[]>(child, 'children') ?? [],
        )) {
          raw.push({ kind: 'node', node });
        }
      }
    }
    const merged: Atom[] = [];
    for (const atom of raw) {
      const last = merged[merged.length - 1];
      if (atom.kind === 'static' && last?.kind === 'static') {
        merged[merged.length - 1] = { kind: 'static', value: last.value + atom.value };
      } else {
        merged.push(atom);
      }
    }
    const out: IrNode[] = [];
    const pushText = (node: IrText | IrTextExpr): void => {
      const last = out[out.length - 1];
      if (last?.kind === 'text' || last?.kind === 'text-expr') out.push({ kind: 'sep' });
      out.push(node);
    };
    for (const atom of merged) {
      if (atom.kind === 'static') pushText({ kind: 'text', value: atom.value });
      else if (atom.kind === 'dynamic')
        pushText({ kind: 'text-expr', expr: atom.expr, node: atom.node });
      else out.push(atom.node);
    }
    return out;
  }
  lowerExpression(expression: AstNode): IrNode[] {
    const expr = unwrapExpression(expression);
    if (expr.type === 'JSXElement') return [this.lowerElement(expr as JSXElementNode)];
    if (expr.type === 'JSXFragment') {
      return this.lowerChildren(nodeField<readonly AstNode[]>(expr, 'children') ?? []);
    }
    if (expr.type === 'ConditionalExpression') {
      const consequent = nodeField<AstNode>(expr, 'consequent');
      const alternate = nodeField<AstNode>(expr, 'alternate');
      if ((consequent && containsJsx(consequent)) || (alternate && containsJsx(alternate))) {
        return [
          {
            kind: 'cond',
            test: nodeField<AstNode>(expr, 'test') ?? expr,
            consequent: consequent ? this.lowerBranch(consequent) : [],
            alternate: alternate ? this.lowerBranch(alternate) : [],
            node: expr,
          },
        ];
      }
    }
    if (expr.type === 'LogicalExpression') {
      const right = nodeField<AstNode>(expr, 'right');
      if (nodeField<string>(expr, 'operator') === '&&' && right && containsJsx(right)) {
        return [
          {
            kind: 'cond',
            test: nodeField<AstNode>(expr, 'left') ?? expr,
            consequent: this.lowerBranch(right),
            alternate: [],
            node: expr,
          },
        ];
      }
    }
    const mapCall = readMapCall(expr);
    if (mapCall && containsJsx(mapCall.callback)) return [this.lowerList(expr, mapCall)];
    const text = staticTextOf(expr);
    if (text !== null) return text.length > 0 ? [{ kind: 'text', value: text }] : [];
    if (isEmptyExpression(expr)) return [];
    return [{ kind: 'text-expr', expr, node: expr }];
  }
  private lowerBranch(expression: AstNode): IrNode[] {
    const expr = unwrapExpression(expression);
    if (isEmptyExpression(expr)) return [];
    if (expr.type === 'JSXElement') return [this.lowerElement(expr as JSXElementNode)];
    if (expr.type === 'JSXFragment') {
      return this.lowerChildren(nodeField<readonly AstNode[]>(expr, 'children') ?? []);
    }
    if (containsJsx(expr)) return this.lowerExpression(expr);
    const text = staticTextOf(expr);
    if (text !== null) return text.length > 0 ? [{ kind: 'text', value: text }] : [];
    return [{ kind: 'text-expr', expr, node: expr }];
  }
  private lowerList(
    callNode: AstNode,
    mapCall: { collection: AstNode; callback: FunctionNode },
  ): IrList {
    const callback = mapCall.callback;
    const itemName = paramName(callback.params[0]);
    const indexName = callback.params.length > 1 ? paramName(callback.params[1]) : null;
    if (!itemName || (callback.params.length > 1 && !indexName)) {
      fail(
        'OEC9050',
        'Keyed list map callbacks need simple identifier parameters.',
        this.ctx,
        callNode,
        'Destructured parameters cannot be rewritten to item signals.',
        'Use `.map((item, index) => ...)`.',
      );
    }
    const extracted = callbackBody(callback);
    const keyExpr = findKeyExpression(extracted.bodyExpression);
    if (keyExpr) scanForbiddenKeys(keyExpr, this.ctx);
    for (const statement of extracted.setupStatements) scanForbiddenKeys(statement, this.ctx);
    return {
      kind: 'list',
      collectionExpr: mapCall.collection,
      itemName,
      indexName,
      keyExpr,
      body: this.lowerBranch(extracted.bodyExpression),
      setupStatements: extracted.setupStatements,
      node: callNode,
    };
  }
}

export function lowerComponentJsx(
  component: AnalyzedComponent,
  source: string,
  filePath: string,
): readonly IrNode[] {
  const ctx: LoweringContext = { source, filePath };
  for (const statement of component.setupStatements) scanForbiddenKeys(statement, ctx);
  const lowerer = new Lowerer(ctx);
  const root = component.rootJsxNode;
  if (component.rootMode !== 'light' && root?.type === 'JSXElement') {
    return lowerer.lowerChildren((root as JSXElementNode).children);
  }
  if (!root) return [];
  const unwrapped = unwrapExpression(root);
  if (unwrapped.type === 'JSXElement') return [lowerer.lowerElement(unwrapped as JSXElementNode)];
  if (unwrapped.type === 'JSXFragment') {
    return lowerer.lowerChildren(nodeField<readonly AstNode[]>(unwrapped, 'children') ?? []);
  }
  return lowerer.lowerExpression(unwrapped);
}

/** Lower one arbitrary JSX expression (used by server codegen for statements). */
export function lowerJsxExpression(
  expression: AstNode,
  source: string,
  filePath: string,
): readonly IrNode[] {
  const ctx: LoweringContext = { source, filePath };
  const lowerer = new Lowerer(ctx);
  return lowerer.lowerExpression(expression);
}

export function renderTemplateHtml(nodes: readonly IrNode[]): string {
  return nodes.map(renderTemplateNode).join('');
}

const ENUMERATED_BOOLEAN_STATIC_ATTRS: ReadonlySet<string> = new Set([
  'spellcheck',
  'draggable',
  'contenteditable',
]);

function renderStaticAttr(name: string, value: string | number | boolean): string {
  const lower = name.toLowerCase();
  const asStringBoolean = lower.startsWith('aria-') || ENUMERATED_BOOLEAN_STATIC_ATTRS.has(lower);
  if (value === false) return asStringBoolean ? ` ${name}="false"` : '';
  if (value === true) return asStringBoolean ? ` ${name}="true"` : ` ${name}=""`;
  const text = String(value);
  let unquotable = text.length > 0;
  for (let i = 0; i < text.length && unquotable; i++) {
    const code = text.charCodeAt(i);
    if (
      code <= 32 ||
      code === 34 ||
      code === 38 ||
      code === 39 ||
      code === 60 ||
      code === 61 ||
      code === 62 ||
      code === 96
    ) {
      unquotable = false;
    }
  }
  return unquotable ? ` ${name}=${text}` : ` ${name}="${escapeAttr(text)}"`;
}

function renderTemplateNode(node: IrNode): string {
  switch (node.kind) {
    case 'text':
      return escapeHtml(node.value);
    case 'text-expr':
      return ' ';
    case 'sep':
      return '<!---->';
    case 'cond':
      return '<!--oe:b:start-->';
    case 'list':
      return '<!--oe:l:start-->';
    case 'element': {
      let open = `<${node.tag}`;
      for (const attr of node.attrs) {
        if (attr.kind === 'static') open += renderStaticAttr(attr.name, attr.value);
      }
      open += '>';
      if (VOID_TAGS.has(node.tag.toLowerCase())) return open;
      return `${open}${node.children.map(renderTemplateNode).join('')}</${node.tag}>`;
    }
    default:
      return '';
  }
}

export function collectClientUnsupportedDiagnostics(
  nodes: readonly IrNode[],
  source: string,
  filePath: string,
): CompilerDiagnostic[] {
  const diagnostics: CompilerDiagnostic[] = [];
  const scan = (list: readonly IrNode[]): void => {
    for (const node of list) {
      if (node.kind === 'element') {
        if (node.isComponent) {
          diagnostics.push({
            code: 'OEC9050',
            message: `Component call site <${node.tag}> is not supported inside a live client island.`,
            severity: 'error',
            loc: offsetToLocation(source, node.node.start, filePath),
            reason: 'Live islands compose through server call-site lowering or light DOM slots.',
            fix: 'Use a native custom element tag or compose components on the server route.',
          });
        }
        for (const attr of node.attrs) {
          if (attr.kind === 'spread') {
            diagnostics.push({
              code: 'OEC9050',
              message: 'JSX spread attributes are not supported inside a live client island.',
              severity: 'error',
              loc: offsetToLocation(source, attr.node.start, filePath),
              reason: 'Unknown attribute key sets cannot be compiled to static DOM bindings.',
              fix: 'List explicit attributes on the element.',
            });
          }
        }
        scan(node.children);
      } else if (node.kind === 'cond') {
        scan(node.consequent);
        scan(node.alternate);
      } else if (node.kind === 'list') {
        scan(node.body);
      }
    }
  };
  scan(nodes);
  return diagnostics;
}

/**
 * The M02 spike's JSX node grammar: attributes, intrinsic elements, component
 * references, fragments, children, condition branches and the keyed list.
 *
 * Split out of `build.ts` (Alpha18 wave 5) as a verbatim move.
 */

import ts from 'typescript';
import { classifyIntrinsicAttribute } from '../semantic-core/attribute-classification.ts';
import type {
  IrAttribute,
  IrChildrenProjection,
  IrComponentRef,
  IrCondition,
  IrDynamicAttribute,
  IrDynamicText,
  IrElement,
  IrExpressionKind,
  IrFragment,
  IrInsertionSite,
  IrList,
  IrNode,
  IrText,
} from './types.ts';
import { type BuildState, error, nextOwner, spanOf, warning } from './build-state.ts';
import { buildExpression, classifyDynamic, unwrap } from './build-expressions.ts';

/**
 * Attribute channel for a dynamic JSX attribute.
 *
 * The classification is the production compiler's, from the one shared
 * `semantic-core/attribute-classification.ts`: the IR must not decide that a
 * `data-*` / `aria-*` / `for` / `tabindex` name is a JS property expando when
 * the production path treats it as an HTML attribute. `tag` feeds the same
 * classifier production sees (it participates in the `<input value>` rule).
 */
function attributeChannel(name: string, tag: string): IrDynamicAttribute['channel'] {
  return classifyIntrinsicAttribute(name, tag);
}

function buildAttributes(state: BuildState, node: ts.JsxAttributes, tag: string): IrAttribute[] {
  const attributes: IrAttribute[] = [];
  for (const property of node.properties) {
    if (ts.isJsxSpreadAttribute(property)) {
      error(
        state,
        'OEIR_SPREAD_UNSUPPORTED',
        'spread attributes are outside the M02 spike grammar',
        property,
      );
      continue;
    }
    const name = property.name.getText(state.sourceFile);
    const initializer = property.initializer;
    if (initializer === undefined) {
      attributes.push({
        kind: 'static-attribute',
        name,
        value: 'true',
        span: spanOf(state.sourceFile, state.file, property),
      });
      continue;
    }
    if (ts.isStringLiteral(initializer)) {
      attributes.push({
        kind: 'static-attribute',
        name,
        value: initializer.text,
        span: spanOf(state.sourceFile, state.file, property),
      });
      continue;
    }
    if (!ts.isJsxExpression(initializer) || initializer.expression === undefined) {
      continue;
    }
    const expressionNode = initializer.expression;
    const channel = attributeChannel(name, tag);
    const expressionKind: IrExpressionKind =
      channel === 'event'
        ? 'handler'
        : channel === 'key'
          ? 'key'
          : classifyDynamic(state, expressionNode);
    attributes.push({
      kind: 'dynamic-attribute',
      name,
      channel,
      expression: buildExpression(state, expressionNode, expressionKind),
      // Only a genuinely tracked read is tracked: a literal or a plain local is
      // not, which is what keeps `value={1}` legal and unclaimed.
      tracked: expressionKind === 'tracked',
      span: spanOf(state.sourceFile, state.file, property),
    });
  }
  return attributes;
}

function isComponentTag(tag: string): boolean {
  return /^[A-Z]/.test(tag);
}

function buildComponentRef(
  state: BuildState,
  node: ts.JsxElement | ts.JsxSelfClosingElement,
  path: string,
): IrComponentRef {
  const opening = ts.isJsxElement(node) ? node.openingElement : node;
  const tag = opening.tagName.getText(state.sourceFile);
  const name = tag.split('.')[0] ?? tag;
  if (!state.scope.bindings.has(name) && name !== state.propsParam) {
    state.scope.bindings.set(name, 'unknown');
  }
  const childNodes = ts.isJsxElement(node) ? node.children : undefined;
  if (
    childNodes !== undefined &&
    childNodes.some((child) => !ts.isJsxText(child) || child.text.trim() !== '')
  ) {
    error(
      state,
      'OEIR_COMPONENT_CHILDREN_UNSUPPORTED',
      'children on a component reference are outside the M02 spike grammar',
      node,
    );
  }
  return {
    kind: 'component-ref',
    id: path,
    name,
    props: buildAttributes(state, opening.attributes, tag),
    span: spanOf(state.sourceFile, state.file, node),
  };
}

function buildChildren(
  state: BuildState,
  children: ts.NodeArray<ts.JsxChild>,
  path: string,
): IrNode[] {
  const out: IrNode[] = [];
  let index = 0;
  for (const child of children) {
    if (ts.isJsxText(child)) {
      const text = child.text.replace(/\s+/g, ' ');
      if (text.trim() === '') continue;
      const node: IrText = {
        kind: 'text',
        id: `${path}.${index}`,
        value: text,
        span: spanOf(state.sourceFile, state.file, child),
      };
      out.push(node);
      index += 1;
      continue;
    }
    const built = buildChild(state, child, `${path}.${index}`);
    if (built !== null) {
      out.push(built);
      index += 1;
    }
  }
  return out;
}

export function buildChild(state: BuildState, child: ts.Node, path: string): IrNode | null {
  if (ts.isJsxText(child)) return null;

  // A component/element child.
  if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child)) {
    const opening = ts.isJsxElement(child) ? child.openingElement : child;
    const tag = opening.tagName.getText(state.sourceFile);
    if (isComponentTag(tag)) return buildComponentRef(state, child, path);
    const children = ts.isJsxElement(child) ? buildChildren(state, child.children, path) : [];
    const node: IrElement = {
      kind: 'element',
      id: path,
      tag,
      attributes: buildAttributes(state, opening.attributes, tag),
      children,
      span: spanOf(state.sourceFile, state.file, child),
    };
    return node;
  }

  if (ts.isJsxFragment(child)) {
    const node: IrFragment = {
      kind: 'fragment',
      id: path,
      children: buildChildren(state, child.children, path),
      span: spanOf(state.sourceFile, state.file, child),
    };
    return node;
  }

  if (!ts.isJsxExpression(child) || child.expression === undefined) return null;

  const expression = unwrap(child.expression);

  // `{props.children}` — a projectable recipe.
  if (
    ts.isPropertyAccessExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    expression.expression.text === state.propsParam &&
    expression.name.text === 'children'
  ) {
    const owner = nextOwner(state, `${state.componentId}#owner1`, 'insertion');
    const projection: IrChildrenProjection = {
      kind: 'children-projection',
      id: path,
      ownerId: owner.id,
      span: spanOf(state.sourceFile, state.file, expression),
    };
    return projection;
  }

  // `{recipe}` — an insertion site for a previously declared recipe.
  if (ts.isIdentifier(expression)) {
    const recipeId = state.recipeNames.get(expression.text);
    if (recipeId !== undefined) {
      const owner = nextOwner(state, `${state.componentId}#owner1`, 'insertion');
      const site: IrInsertionSite = {
        kind: 'insertion-site',
        id: path,
        recipeId,
        ownerId: owner.id,
        span: spanOf(state.sourceFile, state.file, expression),
      };
      return site;
    }
  }

  // `{cond ? a : b}` / `{cond && a}`
  if (ts.isConditionalExpression(expression) || ts.isBinaryExpression(expression)) {
    const binary = ts.isBinaryExpression(expression) ? expression : null;
    const isAnd =
      binary !== null && binary.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken;
    if (ts.isConditionalExpression(expression) || (isAnd && binary !== null)) {
      const testNode = ts.isConditionalExpression(expression) ? expression.condition : binary!.left;
      const consequentNode = ts.isConditionalExpression(expression)
        ? expression.whenTrue
        : binary!.right;
      const alternateNode = ts.isConditionalExpression(expression)
        ? expression.whenFalse
        : undefined;
      const node: IrCondition = {
        kind: 'condition',
        id: path,
        test: buildExpression(state, testNode, classifyDynamic(state, testNode)),
        consequent: branchNodes(state, consequentNode, `${path}.t`),
        alternate:
          alternateNode === undefined ? null : branchNodes(state, alternateNode, `${path}.f`),
        span: spanOf(state.sourceFile, state.file, expression),
      };
      return node;
    }
  }

  // `{items.map(item => <Row .../>)}`
  const list = tryBuildList(state, expression, path);
  if (list !== null) return list;

  // Anything else is a dynamic text slot.
  const kind = classifyDynamic(state, expression);
  const dynamic: IrDynamicText = {
    kind: 'dynamic-text',
    id: path,
    expression: buildExpression(state, expression, kind),
    tracked: kind === 'tracked',
    span: spanOf(state.sourceFile, state.file, expression),
  };
  return dynamic;
}

/** A branch of a condition: JSX element, fragment, or `null`. */
export function branchNodes(state: BuildState, node: ts.Node, path: string): IrNode[] {
  const unwrapped = unwrap(node);
  if (
    unwrapped.kind === ts.SyntaxKind.NullKeyword ||
    unwrapped.kind === ts.SyntaxKind.FalseKeyword ||
    (ts.isIdentifier(unwrapped) && unwrapped.text === 'undefined')
  ) {
    return [];
  }
  if (
    ts.isJsxElement(unwrapped) ||
    ts.isJsxSelfClosingElement(unwrapped) ||
    ts.isJsxFragment(unwrapped)
  ) {
    const built = buildChild(state, unwrapped, path);
    return built === null ? [] : [built];
  }
  error(
    state,
    'OEIR_CONDITION_BRANCH_UNSUPPORTED',
    'a conditional branch must be JSX or null in the M02 spike',
    unwrapped,
  );
  return [];
}

/** The `key` binding on an element or component reference, when authored. */
function findKeyAttribute(attributes: readonly IrAttribute[]): IrDynamicAttribute | undefined {
  return attributes.find(
    (attribute): attribute is IrDynamicAttribute =>
      attribute.kind === 'dynamic-attribute' && attribute.channel === 'key',
  );
}

/** `{items.map(item => <Row key={item.id} .../>)}` */
function tryBuildList(state: BuildState, node: ts.Node, path: string): IrList | null {
  if (!ts.isCallExpression(node)) return null;
  if (!ts.isPropertyAccessExpression(node.expression)) return null;
  if (node.expression.name.text !== 'map') return null;
  const itemsNode = node.expression.expression;
  const callback = node.arguments[0];
  if (
    callback === undefined ||
    (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback))
  ) {
    error(
      state,
      'OEIR_LIST_MAPPER_UNSUPPORTED',
      'a list mapper must be a single inline function',
      node,
    );
    return null;
  }
  const parameter = callback.parameters[0];
  if (parameter === undefined || !ts.isIdentifier(parameter.name)) {
    error(
      state,
      'OEIR_LIST_MAPPER_UNSUPPORTED',
      'a list mapper must take one plain identifier parameter',
      node,
    );
    return null;
  }
  const itemName = parameter.name.text;
  const previous = state.scope.bindings.get(itemName);
  // The item name is not a reactive source; it is a per-entry value.
  state.scope.bindings.set(itemName, 'local');
  const template = branchNodes(state, callback.body, `${path}.item`);
  state.scope.bindings.set(itemName, previous ?? 'local');

  const element = template[0];
  let keyAttribute: IrDynamicAttribute | undefined;
  if (element !== undefined && element.kind === 'element') {
    keyAttribute = findKeyAttribute(element.attributes);
  } else if (element !== undefined && element.kind === 'component-ref') {
    keyAttribute = findKeyAttribute(element.props);
  }

  if (keyAttribute === undefined) {
    warning(
      state,
      'OEIR_UNKEYED_LIST',
      'unkeyed list: positional identity only; add `key` for item identity',
      node,
    );
  }

  const regionOwner = nextOwner(state, `${state.componentId}#owner1`, 'list-item');
  return {
    kind: 'list',
    id: path,
    ownerId: regionOwner.id,
    itemOwner: 'per-entry',
    // The data source keeps its own evaluation semantics: a reactive read stays
    // reactive, an ordinary local stays a snapshot. Forcing this to `local`
    // misrepresented `props.items`.
    items: buildExpression(state, itemsNode, classifyDynamic(state, itemsNode)),
    key: keyAttribute?.expression ?? null,
    template,
    span: spanOf(state.sourceFile, state.file, node),
  };
}

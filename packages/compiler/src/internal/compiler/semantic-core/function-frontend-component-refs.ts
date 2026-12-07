/**
 * The function frontend COMPONENT REFERENCE walk: the props/spread record of a
 * component tag and the children recipe it owns or forwards.
 *
 * Split out of `function-frontend-nodes.ts` (Alpha19 file-size lane); every
 * body below is the original builder's method text moved verbatim. The methods
 * live in a receiver-typed method table that `function-frontend-nodes.ts`
 * merges into the ONE `nodeMethods` table `function-frontend-builder.ts`
 * installs on the builder prototype, so this module stays a DAG leaf that
 * imports only the type of the shared receiver.
 */

import ts from 'typescript';
import { propsParameterKeys } from './props-parameter.ts';
import { CODES, spanOf, unwrap } from './component-body-grammar.ts';
import type {
  FunctionModelComponentRef,
  FunctionModelComponentSpread,
  FunctionModelFragment,
} from './function-model.ts';
import type { FunctionFrontendBuilder } from './function-frontend-builder.ts';

/** Find the initializer of this lexical binding, never a similarly named object. */
function copiedPropsOperand(
  builder: FunctionFrontendBuilder,
  reference: ts.Identifier,
): ts.Identifier | null {
  const body = builder.currentComponentNode?.body;
  const binding = builder.resolved.resolveIdentifier(reference);
  if (binding?.origin.form !== 'local' || body === undefined || !ts.isBlock(body)) return null;
  for (const statement of body.statements) {
    if (
      !ts.isVariableStatement(statement) ||
      !(statement.declarationList.flags & ts.NodeFlags.Const)
    )
      continue;
    for (const { name, initializer } of statement.declarationList.declarations) {
      if (name.getStart() !== binding.declarationSpan.start || initializer === undefined) continue;
      const value = unwrap(initializer);
      if (!ts.isObjectLiteralExpression(value) || value.properties.length !== 1) return null;
      const spread = value.properties[0]!;
      if (!ts.isSpreadAssignment(spread)) return null;
      const operand = unwrap(spread.expression);
      if (!ts.isIdentifier(operand)) return null;
      // The copy is ordinary data and may outlive the recipe's connection.
      // Trust its children key only if the object cannot escape or be mutated.
      const escapes = (node: ts.Node): boolean => {
        if (
          node !== name &&
          ts.isIdentifier(node) &&
          node.text === reference.text &&
          builder.resolved.resolveIdentifier(node)?.declarationSpan.start ===
            binding.declarationSpan.start
        ) {
          let wrapped: ts.Node = node;
          while (ts.isExpression(wrapped.parent) && unwrap(wrapped.parent) === node)
            wrapped = wrapped.parent;
          return !ts.isJsxSpreadAttribute(wrapped.parent);
        }
        return ts.forEachChild(node, escapes) === true;
      };
      return escapes(body) ? null : operand;
    }
  }
  return null;
}

export const componentRefMethods = {
  buildComponentRef(
    this: FunctionFrontendBuilder,
    node: ts.JsxElement | ts.JsxSelfClosingElement,
    opening: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
    tag: string,
    verifyBinding = true,
  ): FunctionModelComponentRef | null {
    const target = this.componentBindings.get(tag);
    if (verifyBinding && target !== undefined && ts.isIdentifier(opening.tagName)) {
      const binding = this.resolved.resolveIdentifier(opening.tagName);
      if (binding?.declarationSpan.start !== target.getStart(this.sourceFile)) {
        this.fail(
          opening.tagName,
          CODES.form,
          `component '<${tag}>' refers to a local value that shadows the component declaration`,
        );
        return null;
      }
    }
    const props = this.buildAttributes(opening.attributes, tag, false);
    const spreads: FunctionModelComponentSpread[] = [];
    for (const attribute of opening.attributes.properties) {
      if (!ts.isJsxSpreadAttribute(attribute)) continue;
      const expression = this.expression(attribute.expression, this.currentEntryMode());
      if (expression !== null) {
        spreads.push({ kind: 'spread', expression, span: spanOf(this.sourceFile, attribute) });
      }
    }
    const spreadProps =
      spreads.length === 0
        ? undefined
        : [...props, ...spreads].sort((left, right) => left.span.start - right.span.start);
    // JSX children on a component reference are the children recipe passed as
    // `props.children` (JSX value model §4.4): one fragment recipe per ref site,
    // owned by the component that authors the ref. A whitespace-only child list
    // builds no node and therefore passes no recipe (same as no children).
    let childrenRecipeId: string | null = null;
    let forwardsChildren: FunctionModelComponentRef['forwardsChildren'];
    if (ts.isJsxElement(node) && node.children.length > 0) {
      const children = this.buildChildren(node.children);
      if (
        spreadProps !== undefined &&
        children.length === 1 &&
        children[0]?.kind === 'children-projection'
      ) {
        forwardsChildren = true;
      } else if (children.length > 0) {
        const fragment: FunctionModelFragment = {
          kind: 'fragment',
          children,
          span: spanOf(this.sourceFile, node),
        };
        childrenRecipeId = this.registerChildrenRecipe(fragment);
      }
    }
    if (spreadProps !== undefined && childrenRecipeId === null && !forwardsChildren) {
      const parameter = this.currentComponentNode?.parameters[0];
      // Only the last spread can safely supply the incoming children recipe.
      // A later object could have overwritten the owned channel at runtime.
      const lastSpread = opening.attributes.properties.findLast(ts.isJsxSpreadAttribute);
      const value = lastSpread === undefined ? undefined : unwrap(lastSpread.expression);
      if (parameter !== undefined && value !== undefined && ts.isIdentifier(value)) {
        const keys = propsParameterKeys(parameter, this.resolveTypeModule);
        if ('members' in keys && keys.members.some(({ name }) => name === 'children')) {
          if (this.resolved.resolveIdentifier(value)?.origin.form === 'prop-param') {
            forwardsChildren = true;
          } else {
            const operand = copiedPropsOperand(this, value);
            if (
              operand !== null &&
              this.resolved.resolveIdentifier(operand)?.declarationSpan.start ===
                parameter.name.getStart()
            ) {
              forwardsChildren = 'copy';
            }
          }
        }
      }
    }
    return {
      kind: 'component-ref',
      name: tag,
      props,
      ...(spreadProps === undefined ? {} : { spreadProps }),
      ...(forwardsChildren === undefined ? {} : { forwardsChildren }),
      childrenRecipeId,
      span: spanOf(this.sourceFile, node),
    };
  },
};

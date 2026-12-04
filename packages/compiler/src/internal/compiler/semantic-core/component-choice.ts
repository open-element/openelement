import ts from 'typescript';
import { CODES, unwrap } from './component-body-grammar.ts';
import { isValueIdentifier } from './expression-refusals.ts';
import type { FunctionFrontendBuilder } from './function-frontend-builder.ts';

export interface ComponentChoice {
  readonly condition: ts.Expression;
  readonly whenTrue: string;
  readonly whenFalse: string;
}

/** A const can preserve its selected component with a single setup-time test. */
export function localComponentChoice(
  host: FunctionFrontendBuilder,
  declaration: ts.VariableDeclaration,
  initializer: ts.Node,
): ComponentChoice | null {
  if (
    !ts.isIdentifier(declaration.name) ||
    !/^[A-Z]/u.test(declaration.name.text) ||
    (declaration.parent.flags & ts.NodeFlags.Const) === 0
  ) {
    return null;
  }
  const selection = ts.isConditionalExpression(initializer)
    ? initializer
    : componentMapSelection(initializer);
  if (selection === null) return null;
  const component = (expression: ts.Expression): string | undefined => {
    const value = unwrap(expression);
    if (!ts.isIdentifier(value)) return undefined;
    const declared = host.componentBindings.get(value.text);
    if (
      declared === undefined ||
      !ts.isFunctionDeclaration(declared.parent) ||
      declared.parent.parameters.length > 0
    )
      return undefined;
    const binding = host.resolved.resolveIdentifier(value);
    // A local function declaration is hoisted; selecting it has no observable
    // read or initialization beyond the selection condition itself.
    if (binding?.declarationSpan.start === declared.getStart(host.sourceFile)) {
      return value.text;
    }
    return undefined;
  };
  const whenTrue = component(selection.whenTrue);
  const whenFalse = component(selection.whenFalse);
  return whenTrue === undefined || whenFalse === undefined
    ? null
    : { condition: selection.condition, whenTrue, whenFalse };
}

/** An inline table with two own entries covers an exhaustive conditional key. */
function componentMapSelection(
  initializer: ts.Node,
): { condition: ts.Expression; whenTrue: ts.Expression; whenFalse: ts.Expression } | null {
  if (!ts.isElementAccessExpression(initializer)) return null;
  const table = unwrap(initializer.expression);
  const key = unwrap(initializer.argumentExpression);
  if (
    !ts.isObjectLiteralExpression(table) ||
    table.properties.length !== 2 ||
    !ts.isConditionalExpression(key)
  ) {
    return null;
  }
  const trueKey = unwrap(key.whenTrue);
  const falseKey = unwrap(key.whenFalse);
  if (
    !ts.isStringLiteral(trueKey) ||
    !ts.isStringLiteral(falseKey) ||
    trueKey.text === falseKey.text
  ) {
    return null;
  }
  const entries = new Map<string, ts.Expression>();
  for (const property of table.properties) {
    if (!ts.isPropertyAssignment(property)) return null;
    const { name } = property;
    if ((!ts.isIdentifier(name) && !ts.isStringLiteral(name)) || name.text === '__proto__')
      return null;
    entries.set(name.text, property.initializer);
  }
  const whenTrue = entries.get(trueKey.text);
  const whenFalse = entries.get(falseKey.text);
  return whenTrue === undefined || whenFalse === undefined
    ? null
    : { condition: key.condition, whenTrue, whenFalse };
}

export function checkComponentChoiceUses(host: FunctionFrontendBuilder, body: ts.Node): void {
  if (host.componentChoices.size === 0 && host.registries.choices.size === 0) return;
  const visit = (node: ts.Node): void => {
    if (ts.isPartOfTypeNode(node)) return;
    if (ts.isIdentifier(node)) {
      const parent = node.parent;
      const isTag =
        (ts.isJsxOpeningElement(parent) ||
          ts.isJsxClosingElement(parent) ||
          ts.isJsxSelfClosingElement(parent)) &&
        parent.tagName === node;
      const isValue =
        isValueIdentifier(node) || (ts.isBindingElement(parent) && parent.initializer === node);
      if (!isTag && isValue) {
        const binding = host.resolved.resolveIdentifier(node);
        if (
          binding !== undefined &&
          (host.componentChoices.has(binding.declarationSpan.start) ||
            host.registries.choices.has(binding.declarationSpan.start))
        ) {
          host.fail(node, CODES.form, 'a component choice may only be used as a JSX tag');
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(body);
}

/** Binding proof for deferred native event callbacks that contain await. */
import ts from 'typescript';
import { classifyIntrinsicAttribute, isComponentTag } from './attribute-classification.ts';
import { isValueIdentifier } from './expression-refusals.ts';
import { hasIslandPolicyStatement } from './island-policy-statement.ts';
import { unwrapExpression, type ResolvedModule } from './scope-resolution-contract.ts';

export function asyncEventFunction(
  node: ts.Node,
): ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | undefined {
  const value = unwrapExpression(node);
  if (
    (ts.isArrowFunction(value) ||
      ((ts.isFunctionExpression(value) || ts.isFunctionDeclaration(value)) &&
        value.asteriskToken === undefined &&
        value.body !== undefined)) &&
    ts.getModifiers(value)?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword)
  ) {
    return value;
  }
}

function isNativeEventReference(node: ts.Identifier): boolean {
  let value: ts.Node = node;
  while (ts.isExpression(value.parent) && unwrapExpression(value.parent) === node) {
    value = value.parent;
  }
  const expression = value.parent;
  if (!ts.isJsxExpression(expression) || !ts.isJsxAttribute(expression.parent)) return false;
  const attribute = expression.parent;
  const element = attribute.parent.parent;
  if (!ts.isIdentifier(element.tagName) || isComponentTag(element.tagName.text)) return false;
  return classifyIntrinsicAttribute(attribute.name.getText(), element.tagName.text) === 'event';
}

/** Intrinsic JSX tag names are literals. A JSX component tag is a lexical read. */
function isRuntimeBindingRead(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (
    (ts.isJsxOpeningElement(parent) ||
      ts.isJsxSelfClosingElement(parent) ||
      ts.isJsxClosingElement(parent)) &&
    parent.tagName === node
  ) {
    return isComponentTag(node.text);
  }
  return isValueIdentifier(node) || (ts.isBindingElement(parent) && parent.initializer === node);
}

/**
 * Setup runs before JSX attributes are lowered. Prove a local const callback
 * is used only as a native event listener before admitting its deferred body.
 */
export function localAsyncEventBindings(
  body: ts.ConciseBody | undefined,
  resolved: ResolvedModule,
): ReadonlySet<number> {
  const candidates = new Map<number, string>();
  const eventBindings = new Set<number>();
  if (body === undefined || !ts.isBlock(body)) return eventBindings;
  for (const statement of body.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name !== undefined &&
      asyncEventFunction(statement) !== undefined
    ) {
      candidates.set(statement.name.getStart(), statement.name.text);
      continue;
    }
    if (
      !ts.isVariableStatement(statement) ||
      !(statement.declarationList.flags & ts.NodeFlags.Const)
    )
      continue;
    for (const declaration of statement.declarationList.declarations) {
      if (
        ts.isIdentifier(declaration.name) &&
        declaration.initializer !== undefined &&
        asyncEventFunction(declaration.initializer) !== undefined
      ) {
        candidates.set(declaration.name.getStart(), declaration.name.text);
      }
    }
  }
  if (candidates.size === 0) return eventBindings;

  const names = new Set(candidates.values());
  const visit = (node: ts.Node): void => {
    if (ts.isPartOfTypeNode(node)) return;
    if (ts.isIdentifier(node) && names.has(node.text) && isRuntimeBindingRead(node)) {
      const start = resolved.resolveIdentifier(node)?.declarationSpan.start;
      if (start !== undefined && candidates.has(start) && node.getStart() !== start) {
        if (isNativeEventReference(node)) eventBindings.add(start);
        else {
          candidates.delete(start);
          eventBindings.delete(start);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(body);
  return eventBindings;
}

export function isAsyncEventValue(
  node: ts.Node,
  resolved: ResolvedModule,
  bindings: ReadonlySet<number>,
): boolean {
  const value = unwrapExpression(node);
  if (ts.isIdentifier(value)) {
    const start = resolved.resolveIdentifier(value)?.declarationSpan.start;
    return start !== undefined && bindings.has(start);
  }
  return asyncEventFunction(value) !== undefined;
}

export interface ModuleAsyncEvent {
  readonly name: string;
  readonly start: number;
  readonly eventOwned: boolean;
}

/** The retained module function may name itself but may only escape as an event listener. */
export function moduleAsyncEvents(resolved: ResolvedModule): readonly ModuleAsyncEvent[] {
  const { sourceFile } = resolved;
  if (!hasIslandPolicyStatement(sourceFile)) return [];
  const declarations = new Map<number, { name: string; pos: number; end: number }>();
  for (const statement of sourceFile.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name !== undefined &&
      asyncEventFunction(statement) !== undefined
    ) {
      declarations.set(statement.name.getStart(sourceFile), {
        name: statement.name.text,
        pos: statement.pos,
        end: statement.end,
      });
    }
  }
  if (declarations.size === 0) return [];
  const names = new Set([...declarations.values()].map(({ name }) => name));
  const events = new Set<number>();
  const escapes = new Set<number>();
  function visit(node: ts.Node): void {
    if (ts.isPartOfTypeNode(node)) return;
    if (ts.isIdentifier(node) && names.has(node.text) && isValueIdentifier(node)) {
      const start = resolved.resolveIdentifier(node)?.declarationSpan.start;
      if (start !== undefined) {
        const declaration = declarations.get(start);
        if (
          declaration !== undefined &&
          (node.pos < declaration.pos || node.end > declaration.end)
        ) {
          if (isNativeEventReference(node)) events.add(start);
          else escapes.add(start);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return [...declarations].map(([start, { name }]) => ({
    name,
    start,
    eventOwned: events.has(start) && !escapes.has(start),
  }));
}

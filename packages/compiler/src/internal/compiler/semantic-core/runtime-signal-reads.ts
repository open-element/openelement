import ts from 'typescript';
import { bindingKey, unwrapExpression, type ResolvedModule } from './scope-resolution-contract.ts';

interface LocalCall {
  readonly name: string;
  readonly start: number;
}

/** Signal reads a JSX slot cannot subscribe to from lexical binding facts alone. */
export interface RuntimeSignalReads {
  readonly opaqueMember: boolean;
  /** Binding keys of locals whose member chain was read via an opaque `.value`. */
  readonly opaqueBindings: readonly string[];
  readonly calls: readonly LocalCall[];
}

function rootIdentifier(expr: ts.Expression): ts.Identifier | undefined {
  let current = unwrapExpression(expr);
  while (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) {
    current = unwrapExpression(current.expression);
  }
  return ts.isIdentifier(current) ? current : undefined;
}

export function collectRuntimeSignalReads(
  expression: ts.Node,
  module: ResolvedModule,
): RuntimeSignalReads | undefined {
  const root = unwrapExpression(expression);
  const closure = ts.isArrowFunction(root) || ts.isFunctionExpression(root);
  let opaqueMember = false;
  const opaqueBindings = new Set<string>();
  const calls: LocalCall[] = [];
  const visit = (node: ts.Node): void => {
    if (node !== root && ts.isFunctionLike(node)) return;
    if (
      ts.isTypeNode(node) ||
      ts.isJsxElement(node) ||
      ts.isJsxFragment(node) ||
      ts.isJsxSelfClosingElement(node)
    )
      return;

    const access =
      (ts.isPropertyAccessExpression(node) && node.name.text === 'value') ||
      (ts.isElementAccessExpression(node) &&
        ts.isStringLiteralLike(node.argumentExpression) &&
        node.argumentExpression.text === 'value');
    if (access) {
      const receiver = unwrapExpression(node.expression);
      const binding = ts.isIdentifier(receiver) ? module.resolveIdentifier(receiver) : undefined;
      // A direct known signal already has a static subscription in this slot.
      // The same read inside a called closure is hidden from its call site.
      const knownSignal = binding?.value === 'signal' || binding?.value === 'computed';
      const directProp = binding?.origin.form === 'prop-param';
      if (!directProp && (closure || !knownSignal)) {
        opaqueMember = true;
        const rootId = rootIdentifier(node.expression);
        const rootBinding = rootId ? module.resolveIdentifier(rootId) : undefined;
        if (rootBinding) opaqueBindings.add(bindingKey(rootBinding.id));
      }
    }
    if (ts.isCallExpression(node)) {
      const callee = unwrapExpression(node.expression);
      if (ts.isIdentifier(callee)) {
        const binding = module.resolveIdentifier(callee);
        if (binding?.origin.form === 'local') {
          calls.push({ name: callee.text, start: binding.declarationSpan.start });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return opaqueMember || calls.length > 0
    ? { opaqueMember, opaqueBindings: [...opaqueBindings], calls }
    : undefined;
}

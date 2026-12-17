/** Source queries for semantic tests. Keep the oracle independent of the production compiler. */
import ts from 'typescript';
import { expect } from 'vitest';
import type { ScopeDiagnostic } from '../../../src/internal/compiler/semantic-core/scope-resolution.ts';

export function findAllNodes<T extends ts.Node>(
  root: ts.Node,
  predicate: (node: ts.Node) => node is T,
): T[] {
  const found: T[] = [];
  const visit = (node: ts.Node): void => {
    if (predicate(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
}

export function findNode<T extends ts.Node>(
  root: ts.Node,
  predicate: (node: ts.Node) => node is T,
): T {
  const found = findAllNodes(root, predicate);
  if (found.length === 0) throw new Error('node not found');
  return found[0]!;
}

export function declarationInitializer(sourceFile: ts.SourceFile, name: string): ts.Expression {
  const declaration = findNode(
    sourceFile,
    (node): node is ts.VariableDeclaration =>
      ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name,
  );
  if (declaration.initializer === undefined) throw new Error(`'${name}' has no initializer`);
  return declaration.initializer;
}

export function codesOf(diagnostics: readonly ScopeDiagnostic[]): string[] {
  return diagnostics.map((diagnostic) => diagnostic.code);
}

export function expectSourceDiagnostic(
  diagnostics: readonly ScopeDiagnostic[],
  code: string,
  source: string,
  slice?: string,
): ScopeDiagnostic {
  const diagnostic = diagnostics.find((candidate) => candidate.code === code);
  expect(diagnostic, `expected ${code}; got [${codesOf(diagnostics).join(', ')}]`).toBeDefined();
  expect(diagnostic!.origin).toBe('source');
  if (slice !== undefined) {
    expect(source.slice(diagnostic!.span.start, diagnostic!.span.end)).toBe(slice);
  }
  return diagnostic!;
}

/**
 * Shared helpers for the scope-resolution semantic suites.
 *
 * Split out of `scope-resolution.test.ts` (Alpha18 wave 3b): the fixture
 * builders, AST node finders, binding helpers and the recording classifier live
 * here once; the three suites own the assertions. Extracted verbatim.
 */

import { expect } from 'vitest';
import ts from 'typescript';
import {
  bindingKey,
  resolveModule,
  type ComponentFunction,
  type ImportClassifier,
  type ResolvedModule,
} from '../../src/internal/compiler/semantic-core/scope-resolution.ts';

export const FILE = '/proj/src/component.tsx';

export const RUNTIME = 'runtime';

export function parse(source: string): ts.SourceFile {
  return ts.createSourceFile(FILE, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
}

export function collectComponents(sourceFile: ts.SourceFile): ComponentFunction[] {
  const components: ComponentFunction[] = [];
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement)) {
      if (
        statement.body !== undefined &&
        statement.name !== undefined &&
        /^[A-Z]/.test(statement.name.text)
      ) {
        components.push(statement);
      }
      continue;
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || !/^[A-Z]/.test(declaration.name.text)) continue;
      const initializer = declaration.initializer;
      if (
        initializer !== undefined &&
        (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
      ) {
        components.push(initializer);
      }
    }
  }
  return components;
}

export interface Fixture {
  readonly source: string;
  readonly sourceFile: ts.SourceFile;
  readonly module: ResolvedModule;
}

export function fixture(
  source: string,
  options: Omit<ResolveModuleOptions, 'components'> & { components?: 'auto' | 'none' } = {},
): Fixture {
  const sourceFile = parse(source);
  const components = options.components === 'none' ? [] : collectComponents(sourceFile);
  const module = resolveModule(sourceFile, { ...options, components });
  return { source, sourceFile, module };
}

export function findNode<T extends ts.Node>(
  root: ts.Node,
  predicate: (node: ts.Node) => node is T,
): T {
  const found = findAllNodes(root, predicate);
  if (found.length === 0) throw new Error('node not found');
  return found[0]!;
}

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

export function jsxSlots(sourceFile: ts.SourceFile): ts.Expression[] {
  return findAllNodes(sourceFile, (node): node is ts.JsxExpression => ts.isJsxExpression(node))
    .map((slot) => slot.expression)
    .filter((expression): expression is ts.Expression => expression !== undefined);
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

export function bindingsNamed(module: ResolvedModule, name: string): ResolvedBinding[] {
  return module.bindings.filter((binding) => binding.id.name === name);
}

export function onlyBinding(module: ResolvedModule, name: string): ResolvedBinding {
  const matches = bindingsNamed(module, name);
  expect(matches, `expected exactly one binding named '${name}'`).toHaveLength(1);
  return matches[0]!;
}

export function bindingNames(module: ResolvedModule, ids: readonly BindingId[]): string[] {
  const names = new Map(
    module.bindings.map((binding) => [bindingKey(binding.id), binding.id.name]),
  );
  // Builtin globals are synthesized on read and not part of the authored inventory.
  return ids.map((id) => names.get(bindingKey(id)) ?? id.name);
}

export function sameBinding(left: BindingId | undefined, right: BindingId | undefined): boolean {
  return left !== undefined && right !== undefined && bindingKey(left) === bindingKey(right);
}

export function scopeKindOf(module: ResolvedModule, id: BindingId): string {
  return module.scopes.find((scope) => scope.id.path === id.scope.path)?.kind ?? 'missing';
}

export interface RecordingClassifier extends ImportClassifier {
  readonly calls: Array<[string, string | null]>;
}

export function runtimeClassifier(overrides: Partial<ImportClassifier> = {}): RecordingClassifier {
  const calls: Array<[string, string | null]> = [];
  const classifier: ImportClassifier = {
    classifySymbol(specifier, importedName) {
      calls.push([specifier, importedName]);
      if (specifier !== RUNTIME) return undefined;
      if (importedName === null) return 'namespace';
      if (importedName === 'signal' || importedName === 'computed') return 'factory';
      if (importedName === 'count') return 'value';
      return undefined;
    },
    classifyValue(specifier, importedName) {
      return specifier === RUNTIME && importedName === 'count' ? 'signal' : undefined;
    },
    classifyCall(specifier, importedName) {
      if (specifier !== RUNTIME) return undefined;
      if (importedName === 'signal') return { call: 'signal' };
      if (importedName === 'computed') return { call: 'computed' };
      return undefined;
    },
    classifyMember(specifier, member) {
      if (specifier !== RUNTIME) return undefined;
      return member === 'signal' || member === 'computed' ? 'factory' : undefined;
    },
    ...overrides,
  };
  return Object.assign(classifier, { calls });
}

export function classifierWith(partial: Partial<ImportClassifier>): ImportClassifier {
  return {
    classifySymbol: () => undefined,
    classifyValue: () => undefined,
    classifyCall: () => undefined,
    ...partial,
  };
}

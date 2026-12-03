/**
 * Shared helpers for the expression-registry semantic suites.
 *
 * Split out of `expression-registry.test.ts` (Alpha18 wave 3b): the AST
 * finders, classifier harness and diagnostic helpers live here once; the suite
 * keeps the assertions. Extracted verbatim.
 */

import { expect } from 'vitest';
import ts from 'typescript';
import { isJsxNode } from '../../src/internal/compiler/semantic-core/expression-lowering.ts';
import {
  createExpressionRegistry,
  type ExpressionRegistry,
} from '../../src/internal/compiler/semantic-core/expression-registry.ts';
import {
  resolveModule,
  type ResolvedModule,
} from '../../src/internal/compiler/semantic-core/scope-resolution.ts';

export const FILE = '/proj/src/expression.tsx';

export const RECIPE_CALLEE = '__oe_recipe_ref';

export function parse(source: string): ts.SourceFile {
  return ts.createSourceFile(FILE, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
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

export function findNode<T extends ts.Node>(
  root: ts.Node,
  predicate: (node: ts.Node) => node is T,
): T {
  const found = findAllNodes(root, predicate);
  if (found.length === 0) throw new Error('node not found');
  return found[0]!;
}

export function collectComponents(sourceFile: ts.SourceFile): ts.FunctionDeclaration[] {
  return findAllNodes(
    sourceFile,
    (node): node is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(node) &&
      node.body !== undefined &&
      node.name !== undefined &&
      /^[A-Z]/.test(node.name.text),
  );
}

export const JSX_PREDICATE = (
  node: ts.Node,
): node is ts.JsxElement | ts.JsxSelfClosingElement | ts.JsxFragment => isJsxNode(node);

export function runtimeClassifier(): ImportClassifier {
  return {
    classifySymbol: (specifier, importedName) => {
      if (specifier !== 'runtime') return undefined;
      if (importedName === 'signal' || importedName === 'computed') return 'factory';
      return undefined;
    },
    classifyValue: () => undefined,
    classifyCall: (specifier, importedName) =>
      specifier === 'runtime' && importedName === 'signal' ? { call: 'signal' } : undefined,
  };
}

export interface Harness {
  readonly source: string;
  readonly sourceFile: ts.SourceFile;
  readonly module: ResolvedModule;
  readonly registry: ExpressionRegistry;
  readonly jsxNodes: readonly ts.Node[];
}

export function harness(
  source: string,
  options: {
    readonly classifier?: ImportClassifier;
    readonly recipeReference?: (jsx: ts.Node) => { callee: string; id: string } | undefined;
  } = {},
): Harness {
  const sourceFile = parse(source);
  const module = resolveModule(sourceFile, {
    components: collectComponents(sourceFile),
    importClassifier: options.classifier ?? runtimeClassifier(),
  });
  const jsxNodes = findAllNodes(sourceFile, JSX_PREDICATE);
  const registry = createExpressionRegistry({
    module,
    recipeReference:
      options.recipeReference ??
      ((jsx) => {
        const index = jsxNodes.indexOf(jsx);
        return index < 0 ? undefined : { callee: RECIPE_CALLEE, id: `r${index}` };
      }),
  });
  return { source, sourceFile, module, registry, jsxNodes };
}

export function parsesAsJs(text: string): boolean {
  const out = ts.transpileModule(text, {
    fileName: 'lowered.js',
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, allowJs: true },
  });
  return (out.diagnostics ?? []).length === 0;
}

export function squeeze(text: string): string {
  return text.replace(/\s+/g, '');
}

export function codesOf(diagnostics: readonly ScopeDiagnostic[]): string[] {
  return diagnostics.map((diagnostic) => diagnostic.code);
}

export function expectDiagnostic(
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

export function declarationInitializer(sourceFile: ts.SourceFile, name: string): ts.Expression {
  const declaration = findNode(
    sourceFile,
    (node): node is ts.VariableDeclaration =>
      ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name,
  );
  if (declaration.initializer === undefined) throw new Error(`'${name}' has no initializer`);
  return declaration.initializer;
}

export function bindingNames(module: ResolvedModule, ids: readonly BindingId[]): string[] {
  const names = new Map(
    module.bindings.map((binding) => [bindingKeyOf(binding.id), binding.id.name]),
  );
  return ids.map((id) => names.get(bindingKeyOf(id)) ?? id.name);
}

export function bindingKeyOf(id: BindingId): string {
  return `${id.scope.path}#${id.name}#${id.declarationOrder}`;
}

export function resolveAnchor(
  record: LoweredExpressionRecord,
  generatedOffset: number,
): { readonly authoredStart: number } | undefined {
  let best: (typeof record.anchors)[number] | undefined;
  for (const anchor of record.anchors) {
    if (anchor.generatedStart > generatedOffset) continue;
    if (
      best === undefined ||
      anchor.generatedStart > best.generatedStart ||
      (anchor.generatedStart === best.generatedStart && anchor.depth > best.depth)
    ) {
      best = anchor;
    }
  }
  return best;
}

export function walkAstNodes(root: ts.Node): ts.Node[] {
  const nodes: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    nodes.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return nodes;
}

export interface DecodedSegment {
  generatedLine: number;
  generatedColumn: number;
  sourceIndex: number;
  sourceLine: number;
  sourceColumn: number;
  nameIndex: number;
}

export function decodeMappings(mappings: string): DecodedSegment[] {
  const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const decodeVlq = (segment: string): number[] => {
    const values: number[] = [];
    let shift = 0;
    let value = 0;
    for (const char of segment) {
      const digit = BASE64.indexOf(char);
      if (digit < 0) throw new Error(`invalid VLQ char ${char}`);
      const continuation = (digit & 32) !== 0;
      value += (digit & 31) << shift;
      if (continuation) {
        shift += 5;
      } else {
        const negative = (value & 1) === 1;
        value >>= 1;
        values.push(negative ? -value : value);
        shift = 0;
        value = 0;
      }
    }
    return values;
  };
  const out: DecodedSegment[] = [];
  const lines = mappings.split(';');
  let sourceIndex = 0;
  let sourceLine = 0;
  let sourceColumn = 0;
  let nameIndex = 0;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    let generatedColumn = 0;
    for (const segment of lines[lineIndex]!.split(',')) {
      if (segment.length === 0) continue;
      const values = decodeVlq(segment);
      generatedColumn += values[0]!;
      if (values.length >= 4) {
        sourceIndex += values[1]!;
        sourceLine += values[2]!;
        sourceColumn += values[3]!;
        if (values.length >= 5) nameIndex += values[4]!;
        out.push({
          generatedLine: lineIndex + 1,
          generatedColumn,
          sourceIndex,
          sourceLine: sourceLine + 1,
          sourceColumn,
          nameIndex,
        });
      }
    }
  }
  return out;
}

export const CONDITIONAL_SOURCE = `function Fixture(props) {
  return props.ok ? <A title="t">{props.name}</A> : null;
}`;

export const LIST_SOURCE = `function Fixture(props) {
  return props.items.map((item) => <Row item={item} />);
}`;

export const RESOLVER_SOURCE = `import { signal } from 'runtime';
function Fixture(props) {
  const s = signal(0);
  const derivedValue = () => s.value;
  const handler = () => { s.value++; };
  const { snapshot } = props;
  const snapshotRead = snapshot;
  const trackedProp = props.name;
  return derivedValue;
}`;

import { findAllNodes } from './testlib/semantic-fixture.ts';
import ts from 'typescript';
import { isJsxNode } from '../../src/internal/compiler/semantic-core/expression-lowering.ts';
import {
  createExpressionRegistry,
  type ExpressionRegistry,
  type LoweredExpressionRecord,
} from '../../src/internal/compiler/semantic-core/expression-registry.ts';
import {
  resolveModule,
  type ResolvedModule,
  type ImportClassifier,
  type BindingId,
} from '../../src/internal/compiler/semantic-core/scope-resolution.ts';

export const FILE = '/proj/src/expression.tsx';

export const RECIPE_CALLEE = '__oe_recipe_ref';

export function parse(source: string, file = FILE): ts.SourceFile {
  return ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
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
    readonly file?: string;
    readonly classifier?: ImportClassifier;
    readonly recipeReference?: (jsx: ts.Node) => { callee: string; id: string } | undefined;
  } = {},
): Harness {
  const sourceFile = parse(source, options.file);
  const module = resolveModule(sourceFile, {
    components: collectComponents(sourceFile),
    importClassifier: options.classifier ?? runtimeClassifier(),
  });
  const jsxNodes: readonly ts.Node[] = findAllNodes(sourceFile, JSX_PREDICATE);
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
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      allowJs: true,
    },
  });
  return (out.diagnostics ?? []).length === 0;
}

export function squeeze(text: string): string {
  return text.replace(/\s+/g, '');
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
  return findAllNodes(root, (_node): _node is ts.Node => true);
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

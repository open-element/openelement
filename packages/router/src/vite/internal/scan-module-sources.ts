import ts from 'typescript';
import { analyzeModuleSemantics } from '@openelement/compiler';
import { ROUTER_MODULE_VOCABULARY } from '@openelement/protocol/module-vocabulary';

export function analyzeStaticImports(source: string, file: string) {
  return analyzeModuleSemantics(source, file, { collectSpecifiers: true });
}

export function analyzeRouterModule(source: string, file: string) {
  return analyzeModuleSemantics(source, file, { vocabulary: ROUTER_MODULE_VOCABULARY });
}

/**
 * The dynamic `import('literal')` specifiers one source spells — the facts a
 * static walk cannot follow, recorded so a caller can diagnose them instead of
 * guessing. A non-literal (computed) argument is invisible here by the same
 * contract: nothing statically provable, nothing reported.
 */
export function dynamicImportSpecifiersOf(source: string, file: string): readonly string[] {
  const specifiers: string[] = [];
  let sourceFile: ts.SourceFile;
  try {
    sourceFile = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      /* setParentNodes */ false,
      file.endsWith('.tsx') || file.endsWith('.jsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
  } catch {
    return specifiers;
  }
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length === 1 &&
      ts.isStringLiteralLike(node.arguments[0]!)
    ) {
      specifiers.push(node.arguments[0]!.text);
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(sourceFile, visit);
  return specifiers;
}

/**
 * Share parser facts among the discovery passes of one startup. Each pass
 * still reads the file it sees; a changed source or parser mode is a cache miss.
 */
export function createModuleScanSources() {
  function memoizeAnalysis<Result>(analyze: (source: string, file: string) => Result) {
    const facts = new Map<string, { source: string; result: Result }>();
    return (source: string, file: string) => {
      const previous = facts.get(file);
      if (previous?.source === source) return previous.result;
      const result = analyze(source, file);
      facts.set(file, { source, result });
      return result;
    };
  }

  return {
    analyzeStaticImports: memoizeAnalysis(analyzeStaticImports),
    dynamicImportSpecifiersOf: memoizeAnalysis(dynamicImportSpecifiersOf),
    analyzeRouterModule: memoizeAnalysis(analyzeRouterModule),
  };
}

export type ModuleScanSources = ReturnType<typeof createModuleScanSources>;

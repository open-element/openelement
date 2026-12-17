import { resolve } from 'node:path';
import ts from 'typescript';

interface StaticModuleSpecifier {
  value: string;
  line: number;
}

export function parseTypeScript(source: string, path = 'source.ts'): ts.SourceFile {
  const kind = path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, kind);
}

function literalText(node: ts.Node | undefined): string | undefined {
  return node && (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node))
    ? node.text
    : undefined;
}

export function moduleSpecifier(node: ts.Node): ts.Expression | undefined {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    return node.moduleSpecifier;
  } else if (ts.isImportTypeNode(node)) {
    return ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined;
  } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
    return node.arguments[0];
  }
  return undefined;
}

export function extractStaticModuleSpecifiers(
  source: string,
  path = 'source.ts',
): StaticModuleSpecifier[] {
  const file = parseTypeScript(source, path);
  const found: StaticModuleSpecifier[] = [];
  const add = (node: ts.Node | undefined): void => {
    const value = literalText(node);
    if (value === undefined || node === undefined) return;
    found.push({ value, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1 });
  };
  const visit = (node: ts.Node): void => {
    add(moduleSpecifier(node));
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

export function resolveAlias(checker: ts.TypeChecker, symbol: ts.Symbol): ts.Symbol {
  let current = symbol;
  const seen = new Set<ts.Symbol>();
  while ((current.flags & ts.SymbolFlags.Alias) !== 0 && !seen.has(current)) {
    seen.add(current);
    current = checker.getAliasedSymbol(current);
  }
  return current;
}

/**
 * Whether an exports-map target is a TypeScript entry this gate enumerates.
 * Non-module targets (the CSS style assets the Tailwind preset and plain-CSS
 * consumers import, #1505) declare no symbols, so they are skipped instead of
 * failing the load. Ambient-declaration targets (#1558's `./css-modules` — a
 * wildcard `declare module` carrier consumed through tsconfig `types`) are
 * the same category: a global script has no module symbol to enumerate.
 */
export function isTypeScriptEntry(source: unknown): source is string {
  return typeof source === 'string' && /\.(?:[cm]?tsx?)$/.test(source) && !/\.d\.ts$/.test(source);
}

// Independent programs keep an entry's ambient declarations out of its
// siblings. Only reuse declaration files during this one read-only snapshot.
export function entryPrograms(paths: Record<string, string[]>) {
  const options: ts.CompilerOptions = {
    allowImportingTsExtensions: true,
    baseUrl: resolve('.'),
    jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    paths,
    skipLibCheck: true,
    strict: true,
    target: ts.ScriptTarget.ESNext,
  };
  const host = declarationHost(options);
  return (entry: string) => ts.createProgram([entry], options, host);
}

export function declarationHost(options: ts.CompilerOptions) {
  const host = ts.createCompilerHost(options);
  const load = host.getSourceFile;
  const declarations = new Map<string, ts.SourceFile>();
  host.getSourceFile = (name, version, onError, fresh) => {
    const existing = fresh ? undefined : declarations.get(name);
    if (existing) return existing;
    const file = load(name, version, onError, fresh);
    if (file?.isDeclarationFile) declarations.set(name, file);
    return file;
  };
  return host;
}

/** Spell computed keys as authored. TypeScript internal symbol IDs depend on traversal order. */
export function publicSymbolName(symbol: ts.Symbol): string {
  const declaration = symbol.valueDeclaration ?? symbol.declarations?.[0];
  if (
    declaration &&
    'name' in declaration &&
    declaration.name &&
    ts.isComputedPropertyName(declaration.name as ts.Node)
  ) {
    return (declaration.name as ts.ComputedPropertyName).getText();
  }
  return symbol.getName();
}

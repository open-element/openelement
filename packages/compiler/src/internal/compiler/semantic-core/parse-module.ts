/**
 * TypeScript parsing policy helper for the strict compilation path (#1473).
 *
 * `ParserPort` returns a TypeScript AST and TypeScript syntax diagnostics; it
 * is not a backend-neutral AST boundary. Other paths, including module analysis
 * and type-check hosts, also parse source. Tolerant discovery and strict
 * compilation have different diagnostic responsibilities and need not share
 * this helper's TSX/ES2022 policy.
 *
 * A future parser change requires auditing those consumers, AST assumptions,
 * source locations and diagnostics. TypeScript API maintenance or another
 * parser's decorator support may motivate evaluation, but do not establish a
 * drop-in replacement or a one-file backend swap.
 */

import ts from 'typescript';

/** Authored source parsed to a TS AST, together with the parse's syntax diagnostics. */
export interface ParsedModule {
  readonly sourceFile: ts.SourceFile;
  readonly syntaxDiagnostics: readonly ts.Diagnostic[];
}

/**
 * The parse boundary: source in, TS AST plus syntax diagnostics out. The
 * caller fails closed on any syntax diagnostic; the port never throws.
 */
export interface ParserPort {
  parseModule(source: string, fileName: string): ParsedModule;
}

/** Inline TSX and inline JSX JSDoc annotations feed the same props readers. */
export function authoredPropsType(parameter: ts.ParameterDeclaration): ts.TypeNode | undefined {
  const isJavaScriptJsx = parameter.getSourceFile().fileName.split('?', 1)[0]!.endsWith('.jsx');
  return parameter.type ?? (isJavaScriptJsx ? ts.getJSDocType(parameter) : undefined);
}

/** AST-only readers share the strict lane's TSX syntax without emitting JavaScript. */
export function parseTsxSourceFile(source: string, fileName: string): ts.SourceFile {
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
}

/** Check emitted JavaScript with TypeScript's syntax-only parser. */
export function parsesGeneratedModule(text: string, fileName: string): boolean {
  const source = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.ES2022,
    false, // Only syntax diagnostics are read, so parent links are unnecessary.
    ts.ScriptKind.JS,
  );
  const parseDiagnostics = (source as unknown as { parseDiagnostics?: readonly unknown[] })
    .parseDiagnostics;
  return (parseDiagnostics ?? []).length === 0;
}

function scriptKindForModule(fileName: string): ts.ScriptKind {
  const clean = fileName.split('?', 1)[0]!;
  if (clean.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (clean.endsWith('.js') || clean.endsWith('.mjs') || clean.endsWith('.cjs')) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TSX;
}

const SYNTAX_COMPILER_OPTIONS: ts.CompilerOptions = {
  jsx: ts.JsxEmit.ReactJSX,
  target: ts.ScriptTarget.ES2022,
  isolatedModules: true,
  allowNonTsExtensions: true,
  noLib: true,
  noResolve: true,
  skipLibCheck: true,
  noEmit: true,
};

function syntacticDiagnosticsOf(sourceFile: ts.SourceFile): readonly ts.Diagnostic[] {
  const inputFileName = sourceFile.fileName;
  const normalizedInput = inputFileName.replaceAll('\\', '/');
  const host: ts.CompilerHost = {
    getSourceFile: (name) =>
      name.replaceAll('\\', '/') === normalizedInput ? sourceFile : undefined,
    writeFile: () => {},
    getDefaultLibFileName: () => 'lib.d.ts',
    useCaseSensitiveFileNames: () => false,
    getCanonicalFileName: (name) => name,
    getCurrentDirectory: () => '',
    getNewLine: () => '\n',
    fileExists: (name) => name.replaceAll('\\', '/') === normalizedInput,
    readFile: () => '',
    directoryExists: () => true,
    getDirectories: () => [],
  };
  return ts
    .createProgram([inputFileName], SYNTAX_COMPILER_OPTIONS, host)
    .getSyntacticDiagnostics(sourceFile);
}

/** The one TypeScript-backed `ParserPort` implementation. */
export const typescriptParser: ParserPort = {
  parseModule(source, fileName) {
    const scriptKind = scriptKindForModule(fileName);
    const sourceFile = ts.createSourceFile(
      fileName,
      source,
      ts.ScriptTarget.ES2022,
      true,
      scriptKind,
    );
    const parseDiagnostics = (
      sourceFile as unknown as { parseDiagnostics?: readonly ts.Diagnostic[] }
    ).parseDiagnostics;
    if (scriptKind === ts.ScriptKind.TSX && parseDiagnostics?.length === 0) {
      return { sourceFile, syntaxDiagnostics: [] };
    }
    return { sourceFile, syntaxDiagnostics: syntacticDiagnosticsOf(sourceFile) };
  },
};

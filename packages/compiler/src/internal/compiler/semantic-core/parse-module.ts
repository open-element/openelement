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

/** Vite intermediates can retain a typed preamble until Vite strips the types. */
export function parsesGeneratedModule(text: string, fileName: string): boolean {
  const source = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.ES2022,
    false, // Only syntax diagnostics are read, so parent links are unnecessary.
  );
  return syntacticDiagnosticsOf(source).length === 0;
}

function scriptKindForModule(fileName: string): ts.ScriptKind {
  const clean = fileName.split('?', 1)[0]!;
  if (clean.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (clean.endsWith('.js') || clean.endsWith('.mjs')) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TSX;
}

const SYNTAX_COMPILER_OPTIONS: ts.CompilerOptions = {
  jsx: ts.JsxEmit.ReactJSX,
  target: ts.ScriptTarget.ES2022,
  isolatedModules: true,
  allowJs: true,
  types: [],
  noLib: true,
  noResolve: true,
  skipLibCheck: true,
  noEmit: true,
};

let currentSyntacticFile: ts.SourceFile | undefined;

/**
 * One reusable virtual compiler host for syntax-only programs. It never calls
 * `ts.createCompilerHost` or touches the filesystem: the single file being
 * checked is handed in through `currentSyntacticFile`, and module resolution
 * is disabled.
 */
const SYNTAX_HOST: ts.CompilerHost = {
  getSourceFile: () => currentSyntacticFile,
  getDefaultLibFileName: () => '',
  writeFile: () => {},
  getCurrentDirectory: () => '',
  getCanonicalFileName: (fileName) => fileName,
  useCaseSensitiveFileNames: () => true,
  getNewLine: () => '\n',
  fileExists: () => false,
  readFile: () => undefined,
  directoryExists: () => false,
  getDirectories: () => [],
  resolveModuleNameLiterals: (names) => names.map(() => ({ resolvedModule: undefined })),
};

interface SourceFileSyntacticInternals {
  readonly parseDiagnostics?: readonly ts.Diagnostic[];
}

function syntacticDiagnosticsOf(sourceFile: ts.SourceFile): readonly ts.Diagnostic[] {
  // TypeScript source files carry their parser diagnostics on the AST and the
  // syntactic program answer is just the sorted/deduplicated parse list. JS
  // files additionally need TypeScript's JS-specific checks (for example
  // type annotations in a `.js` module), so those keep the program path.
  if ((sourceFile.flags & ts.NodeFlags.JavaScriptFile) === 0) {
    const parseDiagnostics = (sourceFile as ts.SourceFile & SourceFileSyntacticInternals)
      .parseDiagnostics;
    if (parseDiagnostics !== undefined) {
      return ts.sortAndDeduplicateDiagnostics(parseDiagnostics);
    }
  }
  const previousFile = currentSyntacticFile;
  currentSyntacticFile = sourceFile;
  try {
    return ts
      .createProgram([sourceFile.fileName], SYNTAX_COMPILER_OPTIONS, SYNTAX_HOST)
      .getSyntacticDiagnostics(sourceFile);
  } finally {
    currentSyntacticFile = previousFile;
  }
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
    return { sourceFile, syntaxDiagnostics: syntacticDiagnosticsOf(sourceFile) };
  },
};

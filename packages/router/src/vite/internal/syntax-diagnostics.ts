import ts from '@openelement/compiler/internal/typescript';

// Reuse the scanned AST. The program has no library or import graph.
export function syntaxDiagnostics(file: ts.SourceFile): readonly ts.Diagnostic[] {
  const options: ts.CompilerOptions = {
    noLib: true,
    noResolve: true,
    allowJs: true,
    types: [],
    noEmit: true,
    jsx: ts.JsxEmit.Preserve,
  };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = () => file;
  // noResolve limits the graph but still asks the host to locate imports.
  host.resolveModuleNameLiterals = (names) => names.map(() => ({ resolvedModule: undefined }));
  return ts.createProgram([file.fileName], options, host).getSyntacticDiagnostics(file);
}

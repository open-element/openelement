import ts from 'typescript';

export interface ProjectSourceFiles {
  get(
    file: string,
    text: string,
    options: ts.ScriptTarget | ts.CreateSourceFileOptions,
  ): ts.SourceFile;
  clear(): void;
}

/**
 * Parsed SourceFiles keyed by path and text. Every Program rebuild asks the
 * host for the whole graph; retaining the parse of unchanged bytes is what
 * keeps a one-file edit from re-parsing every module and declaration file.
 */
export function createProjectSourceFiles(): ProjectSourceFiles {
  const files = new Map<string, { readonly text: string; readonly file: ts.SourceFile }>();
  return {
    get(file, text, options) {
      const cached = files.get(file);
      if (cached !== undefined && cached.text === text) return cached.file;
      const parsed = ts.createSourceFile(file, text, options, true);
      files.set(file, { text, file: parsed });
      return parsed;
    },
    clear(): void {
      files.clear();
    },
  };
}

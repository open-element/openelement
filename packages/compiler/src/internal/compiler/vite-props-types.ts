import { isAbsolute } from 'node:path';
import ts from 'typescript';
import type { PropsTypeModuleResolver } from './semantic-core/props-type.ts';

const RESOLUTION: ts.CompilerOptions = {
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
};

/** Resolve only file-backed relative type imports. Cache ASTs for this transform. */
export function vitePropsTypeModules(
  moduleId: string,
  importerId: string,
  toModuleId: (filename: string) => string,
  watch: (filename: string) => void,
): {
  readonly resolve: PropsTypeModuleResolver;
  readonly source: (moduleId: string) => string | undefined;
} {
  const paths = new Map([[moduleId, importerId.split('?', 1)[0]!]]);
  const files = new Map<string, ts.SourceFile>();
  return {
    resolve(importer, specifier) {
      const path = paths.get(importer.fileName);
      if (!path || !isAbsolute(path) || !/^\.\.?\//u.test(specifier)) return undefined;

      const result = ts.resolveModuleName(specifier, path, RESOLUTION, ts.sys).resolvedModule;
      const filename = result?.resolvedFileName;
      if (filename === undefined || !/\.(?:[cm]?ts|tsx)$/u.test(filename)) return undefined;
      const id = toModuleId(filename);
      const old = files.get(id);
      if (old !== undefined) return old;
      const source = ts.sys.readFile(filename);
      if (source === undefined) return undefined;
      const parsed = ts.createSourceFile(id, source, ts.ScriptTarget.ES2022, true);
      paths.set(id, filename);
      files.set(id, parsed);
      watch(filename);
      return parsed;
    },
    source(id) {
      return files.get(id)?.text;
    },
  };
}

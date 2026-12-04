import { dirname, isAbsolute } from 'node:path';
import ts from 'typescript';
import type { PropsTypeModuleResolver } from './semantic-core/props-type.ts';

const DEFAULT_RESOLUTION: ts.CompilerOptions = {
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
};

/** Load only the options the authored project uses to resolve its imports. */
function readResolutionOptions(
  entry: string,
  watch: (filename: string) => void,
): ts.CompilerOptions | null {
  const config = ts.findConfigFile(dirname(entry), ts.sys.fileExists);
  if (config === undefined) return DEFAULT_RESOLUTION;
  const parsed = ts.getParsedCommandLineOfConfigFile(
    config,
    {},
    {
      ...ts.sys,
      readDirectory: () => [],
      readFile(filename) {
        const source = ts.sys.readFile(filename);
        if (source !== undefined) watch(filename);
        return source;
      },
      onUnRecoverableConfigFileDiagnostic() {},
    },
  );
  // No-inputs is expected because we deliberately skip enumerating the project.
  // All other config failures leave the import unproved.
  if (parsed === undefined || parsed.errors.some((error) => error.code !== 18003)) return null;
  // A solution config can delegate this file to another project's options.
  // Without a direct file entry, it does not prove which resolution applies.
  if ((parsed.projectReferences?.length ?? 0) > 0 && !parsed.fileNames.includes(entry)) {
    return null;
  }
  return parsed.options;
}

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
  const entry = importerId.split('?', 1)[0]!;
  const paths = new Map([[moduleId, entry]]);
  let options: ts.CompilerOptions | null | undefined;
  const files = new Map<string, ts.SourceFile>();
  return {
    resolve(importer, specifier) {
      const path = paths.get(importer.fileName);
      if (!path || !isAbsolute(path) || !/^\.\.?\//u.test(specifier.text)) return undefined;

      if (options === undefined) options = readResolutionOptions(entry, watch);
      if (options === null) return undefined;
      importer.impliedNodeFormat ??= ts.getImpliedNodeFormatForFile(
        path,
        undefined,
        ts.sys,
        options,
      );
      const mode = ts.getModeForUsageLocation(importer, specifier, options);
      const result = ts.resolveModuleName(
        specifier.text,
        path,
        options,
        ts.sys,
        undefined,
        undefined,
        mode,
      ).resolvedModule;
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

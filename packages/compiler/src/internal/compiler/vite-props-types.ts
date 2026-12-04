import ts from 'typescript';
import type { DevEnvironment, Environment, Plugin, ViteDevServer } from 'vite';
import type { PropsTypeModuleResolver } from './semantic-core/props-type.ts';
import {
  isAbsoluteModulePath,
  moduleFileDirectory,
  toPosixModulePath,
} from './vite-module-path.ts';

const TYPE_SOURCE = /\.(?:[cm]?ts|tsx)$/u;
const DEFAULT_RESOLUTION: ts.CompilerOptions = {
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
};

/** Connect file creation/removal to the existing Vite transform cache and HMR graph. */
export function createVitePropsTypeWatch() {
  const states = new WeakMap<
    DevEnvironment,
    { server: ViteDevServer; owners: Map<string, Set<string>>; addedWatches: Set<string> }
  >();

  function affectedOwners(environment: DevEnvironment, file: string) {
    const affected = [];
    for (const [id, files] of states.get(environment)?.owners ?? []) {
      if (!files.has(file)) continue;
      const owner = environment.moduleGraph.getModuleById(id);
      if (owner !== undefined) affected.push(owner);
    }
    return affected;
  }

  const hooks: Pick<
    Plugin,
    'configureServer' | 'perEnvironmentWatchChangeDuringDev' | 'watchChange' | 'hotUpdate'
  > = {
    configureServer(server) {
      const addedWatches = new Set<string>();
      for (const environment of Object.values(server.environments)) {
        states.set(environment, { server, owners: new Map(), addedWatches });
      }
    },
    perEnvironmentWatchChangeDuringDev: true,
    watchChange(file, { event }) {
      const { environment } = this;
      if (environment.mode !== 'dev' || event === 'update') return;
      if (event === 'delete') {
        for (const module of environment.moduleGraph.getModulesByFile(file) ?? []) {
          if (module.id !== null) states.get(environment)?.owners.delete(module.id);
        }
      }
      // With HMR disabled Vite still serves cached transforms, but skips hotUpdate.
      if (environment.config.server.hmr === false) {
        for (const owner of affectedOwners(environment, file)) {
          environment.moduleGraph.invalidateModule(owner);
        }
      }
    },
    hotUpdate({ type, file, modules }) {
      if (type === 'update') return;
      const affected = affectedOwners(this.environment, file);
      if (affected.length > 0) return [...new Set([...modules, ...affected])];
    },
  };

  return {
    hooks,
    begin(environment: Environment | undefined, id: string) {
      if (environment?.mode !== 'dev') return undefined;
      const state = states.get(environment);
      if (state === undefined) return undefined;
      const { server, owners, addedWatches } = state;
      owners.delete(id);
      let files: Set<string> | undefined;
      return (file: string, missing: boolean) => {
        const filename = toPosixModulePath(file);
        if (files === undefined) {
          files = new Set();
          owners.set(id, files);
        }
        files.add(filename);
        const root = server.config.root;
        if (
          missing &&
          !addedWatches.has(filename) &&
          !filename.startsWith(root.endsWith('/') ? root : `${root}/`)
        ) {
          // Vite already watches its root. For an external candidate watch only that path.
          addedWatches.add(filename);
          server.watcher.add(filename);
        }
      };
    },
  };
}

/** Load only the options the authored project uses to resolve its imports. */
function readResolutionOptions(
  entry: string,
  watch: (filename: string) => void,
): ts.CompilerOptions | null {
  const config = ts.findConfigFile(moduleFileDirectory(entry), ts.sys.fileExists);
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
  watchTypeFile?: (filename: string, missing: boolean) => void,
): {
  readonly resolve: PropsTypeModuleResolver;
  readonly source: (moduleId: string) => string | undefined;
} {
  const entry = toPosixModulePath(importerId.split('?', 1)[0]!);
  const paths = new Map([[moduleId, entry]]);
  let options: ts.CompilerOptions | null | undefined;
  const files = new Map<string, ts.SourceFile>();
  const resolutionHost: ts.ModuleResolutionHost =
    watchTypeFile === undefined
      ? ts.sys
      : {
          ...ts.sys,
          // directoryExists is optional. Let TypeScript also probe files in directories
          // that can be created later, up to the first successful resolution.
          directoryExists: undefined,
          fileExists(filename) {
            const exists = ts.sys.fileExists(filename);
            // This host handles only relative import resolution. A directory's
            // manifest can redirect the entry while all source files stay put.
            // Package-format checks for the importer still use ts.sys.
            if (
              filename === 'package.json' ||
              toPosixModulePath(filename).endsWith('/package.json')
            ) {
              watchTypeFile(filename, !exists);
              if (exists) watch(filename);
            } else if (!exists && TYPE_SOURCE.test(filename)) {
              watchTypeFile(filename, true);
            }
            return exists;
          },
        };
  return {
    resolve(importer, specifier) {
      const path = paths.get(importer.fileName);
      if (!path || !isAbsoluteModulePath(path) || !/^\.\.?\//u.test(specifier.text))
        return undefined;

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
        resolutionHost,
        undefined,
        undefined,
        mode,
      ).resolvedModule;
      const filename = result?.resolvedFileName;
      if (filename === undefined || !TYPE_SOURCE.test(filename)) return undefined;
      watchTypeFile?.(filename, false);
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

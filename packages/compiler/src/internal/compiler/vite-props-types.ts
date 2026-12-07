import type { DevEnvironment, Environment, Plugin, ViteDevServer } from 'vite';
import { isTypeScriptSourcePath, toPosixModulePath } from './vite-module-path.ts';
import type { ProjectTypeObservation } from './project-props-types.ts';

interface OwnerWatches {
  readonly files: Set<string>;
  declarationScope?: (file: string) => boolean;
}

export interface VitePropsTypeWatch {
  readonly hooks: Pick<
    Plugin,
    'configureServer' | 'perEnvironmentWatchChangeDuringDev' | 'watchChange' | 'hotUpdate'
  >;
  clear(environment: Environment | undefined, id: string): void;
  begin(environment: Environment | undefined, id: string): ProjectTypeObservation | undefined;
}

/** Connect file creation/removal to the existing Vite transform cache and HMR graph. */
export function createVitePropsTypeWatch(
  invalidate: (file: string, event: 'create' | 'delete' | 'update') => void,
): VitePropsTypeWatch {
  const states = new WeakMap<
    DevEnvironment,
    { server: ViteDevServer; owners: Map<string, OwnerWatches>; addedWatches: Set<string> }
  >();

  function affectedOwners(environment: DevEnvironment, file: string, checkFiles: boolean) {
    const canContributeTypes = isTypeScriptSourcePath(file);
    if (!checkFiles && !canContributeTypes) return [];
    const affected = [];
    const scopes = new Map<NonNullable<OwnerWatches['declarationScope']>, boolean>();
    function matches(watch: OwnerWatches) {
      // An observed contributor can stop being ambient or disappear.
      if (watch.files.has(file)) return true;
      const scope = watch.declarationScope;
      if (!canContributeTypes || scope === undefined) return false;
      const known = scopes.get(scope);
      if (known !== undefined) return known;
      const matches = scope(file);
      scopes.set(scope, matches);
      return matches;
    }
    for (const [id, watch] of states.get(environment)?.owners ?? []) {
      const owner = environment.moduleGraph.getModuleById(id);
      if (owner !== undefined && matches(watch)) affected.push(owner);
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
      if (environment.mode !== 'dev') return;
      invalidate(file, event);
      if (event === 'delete') {
        for (const module of environment.moduleGraph.getModulesByFile(file) ?? []) {
          if (module.id !== null) states.get(environment)?.owners.delete(module.id);
        }
      }
      // With HMR disabled Vite still serves cached transforms, but skips hotUpdate.
      if (environment.config.server.hmr === false) {
        for (const owner of affectedOwners(environment, file, event !== 'update')) {
          environment.moduleGraph.invalidateModule(owner);
        }
      }
    },
    hotUpdate({ type, file, modules }) {
      const affected = affectedOwners(this.environment, file, type !== 'update');
      if (affected.length > 0) return [...new Set([...modules, ...affected])];
    },
  };

  return {
    hooks,
    clear(environment: Environment | undefined, id: string) {
      if (environment?.mode === 'dev') states.get(environment)?.owners.delete(id);
    },
    begin(environment: Environment | undefined, id: string): ProjectTypeObservation | undefined {
      if (environment?.mode !== 'dev') return undefined;
      const state = states.get(environment);
      if (state === undefined) return undefined;
      const { server, owners, addedWatches } = state;
      owners.delete(id);
      const watch: OwnerWatches = { files: new Set() };
      return {
        file(file, missing) {
          const filename = toPosixModulePath(file);
          owners.set(id, watch);
          watch.files.add(filename);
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
        },
        declarationScope(includes) {
          owners.set(id, watch);
          watch.declarationScope = includes;
        },
      };
    },
  };
}

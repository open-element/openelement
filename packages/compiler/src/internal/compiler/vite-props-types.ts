import type { DevEnvironment, Environment, Plugin, ViteDevServer } from 'vite';
import { toPosixModulePath } from './vite-module-path.ts';

/** Connect file creation/removal to the existing Vite transform cache and HMR graph. */
export function createVitePropsTypeWatch(
  invalidate: (file: string, event: 'create' | 'delete' | 'update') => void,
) {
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
      if (environment.mode !== 'dev') return;
      invalidate(file, event);
      if (event === 'update') return;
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
    clear(environment: Environment | undefined, id: string) {
      if (environment?.mode === 'dev') states.get(environment)?.owners.delete(id);
    },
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

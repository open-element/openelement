import type { PluginOption } from 'vite';
import {
  REGISTER_ISLAND_RUNTIME_SPECIFIER,
  registerIslandRuntime,
} from '../vite/internal/ssg/entry-client-codegen.ts';
import {
  RESOLVED_CLIENT_ENTRY_ID,
  VIRTUAL_CLIENT_ENTRY_ID,
} from '../vite/internal/ssg/client-entry-virtual-id.ts';
export { RESOLVED_CLIENT_ENTRY_ID, VIRTUAL_CLIENT_ENTRY_ID };
import { ISLAND_ACTIVATION_PREFIX } from '../vite/internal/ssg/document-island-catalogue.ts';
import {
  resolveClientRuntime,
  VIRTUAL_RUNTIME_SPECIFIERS,
} from '../vite/internal/runtime-module-path.ts';
import {
  ELEMENT_RUNTIME_ENTRY_SPECIFIER,
  documentServiceModuleIds,
  resolveElementRuntimeIdentity,
} from '../vite/internal/element-runtime-chunk.ts';
import { resolvePackageIslandProvider } from '../vite/internal/package-island-provider.ts';
import { browserEntryGraphPlugin } from '../vite/internal/browser-entry-graph.ts';
import { findBuildWorkspaceRootOrUndefined } from '../vite/workspace-alias.ts';
import type { ClientBuildState } from './build-client-setup.ts';

/**
 * Compact production replacement for Vite's dynamic-import preload helper.
 * The client entry's dynamic imports are either dependency-free or CSS-only
 * (the resolver already filters JS dependency hints), so the helper only needs
 * to create the link, wait for CSS, and then run the import. Same link shape
 * and nonce-free CSP-safe modulepreload behavior in a few hundred bytes.
 */
function compactPreloadHelperSource(base: string): string {
  const prefix = `${base}client/`;
  return `function handlePreloadError(err) {
  if (typeof window === 'undefined') throw err;
  const e = new Event('vite:preloadError', { cancelable: true });
  e.payload = err;
  window.dispatchEvent(e);
  if (!e.defaultPrevented) throw err;
}
export function __vitePreload(load, deps) {
  if (!deps || deps.length === 0) return load().catch(handlePreloadError);
  return Promise.all(
    deps.map((dep) => {
      const href = new URL(${JSON.stringify(prefix)} + dep, import.meta.url).href;
      const css = href.endsWith('.css');
      const link = document.createElement('link');
      link.rel = css ? 'stylesheet' : 'modulepreload';
      link.crossOrigin = '';
      link.href = href;
      document.head.appendChild(link);
      if (css) {
        return new Promise((resolve, reject) => {
          link.onload = resolve;
          link.onerror = () => reject(Error('Unable to preload CSS for ' + href));
        });
      }
    }),
  )
    .then(() => load())
    .catch(handlePreloadError);
}
`;
}

export function createClientBuildPlugins(input: ClientBuildState): PluginOption[] {
  const {
    root,
    clientOutDir,
    clientBase,
    activationModules,
    directActivationSources,
    islandModuleIds,
    parsedModuleIds,
    packageSpecifiers,
    declaredIslandSpecifiers,
    entryHasClientJs,
    runtimeState: runtime,
    buildClientEntryCode,
  } = input;
  return [
    {
      name: 'open:compact-preload-helper',
      enforce: 'pre',
      resolveId(source) {
        if (source === '\0vite/preload-helper.js' || source === 'vite/preload-helper.js') {
          return '\0vite/preload-helper-compact.js';
        }
        return null;
      },
      load(id) {
        if (id !== '\0vite/preload-helper-compact.js') return null;
        return compactPreloadHelperSource(clientBase);
      },
    },
    {
      name: 'open:exclude-preact-rts',
      resolveId(id: string) {
        if (id === 'preact-render-to-string') {
          return '\0empty-preact-rts';
        }
        return null;
      },
      load(id: string) {
        if (id === '\0empty-preact-rts') {
          return 'export const renderToString = () => { throw new Error("preact-render-to-string is not available in browser"); };';
        }
        return null;
      },
    },
    {
      name: 'open:virtual-client-entry',
      resolveId(id) {
        if (id === VIRTUAL_CLIENT_ENTRY_ID) return RESOLVED_CLIENT_ENTRY_ID;
        if (activationModules.has(id) || id === REGISTER_ISLAND_RUNTIME_SPECIFIER) return '\0' + id;
        return resolveClientRuntime(id);
      },
      load(id) {
        if (id === RESOLVED_CLIENT_ENTRY_ID) return buildClientEntryCode();
        if (id === '\0' + REGISTER_ISLAND_RUNTIME_SPECIFIER) return registerIslandRuntime;
        if (id.startsWith('\0' + ISLAND_ACTIVATION_PREFIX)) {
          return activationModules.get(id.slice(1))?.code;
        }
      },
    },
    {
      name: 'open:island-activation-emission',
      buildStart() {
        for (const [id, activation] of activationModules) {
          const kind = activation.direct ? 'island' : 'activate';
          this.emitFile({
            type: 'chunk',
            id,
            // Document selections already identify their tags. Keep site-wide
            // names for existing host scripts and per-component asset rules.
            name: input.catalogue === 'document' ? kind : kind + '-' + activation.tags[0],
            preserveSignature: 'strict',
          });
        }
      },
    },
    {
      name: 'open:island-identity-resolution',
      buildStart: {
        async handler() {
          // Resolve each admitted island's declared specifier once, through
          // this build's own resolver — the same plugin container, alias
          // table and node_modules layout the generated client entry's
          // dynamic imports go through (the virtual entry module is the
          // importer, exactly as for the entry's own imports). The result
          // is the island identity the chunk grouping and the asset
          // manifest join consume; no other mechanism resolves island
          // specifiers.
          for (const specifier of declaredIslandSpecifiers) {
            const resolved = await this.resolve(specifier, RESOLVED_CLIENT_ENTRY_ID);
            if (!resolved) {
              this.error(
                `Admitted island "${specifier}" does not resolve in the client build ` +
                  `(importer: ${VIRTUAL_CLIENT_ENTRY_ID}) — an island must resolve to a real ` +
                  `module, not stay a bare declaration`,
              );
            }
            islandModuleIds.set(specifier, resolved.id);
          }
          for (const activation of activationModules.values()) {
            if (activation.direct)
              directActivationSources.add(islandModuleIds.get(activation.modulePath)!);
          }
          // #1544: resolve the Element package identity before checking emitted modules.
          // Resolving the entry locates the package without adding a bundle
          // dependency. Emitted module IDs determine whether a chunk ships.
          const runtimeResolved = await this.resolve(
            ELEMENT_RUNTIME_ENTRY_SPECIFIER,
            RESOLVED_CLIENT_ENTRY_ID,
          );
          if (runtimeResolved) {
            runtime.identity = resolveElementRuntimeIdentity(runtimeResolved.id);
          } else {
            this.error(
              `The element runtime "${ELEMENT_RUNTIME_ENTRY_SPECIFIER}" does not resolve in the ` +
                `client build (importer: ${VIRTUAL_CLIENT_ENTRY_ID}) — the shared ` +
                `runtime modules cannot be identified`,
            );
          }
          if (entryHasClientJs) {
            const services = await this.resolve(
              VIRTUAL_RUNTIME_SPECIFIERS.documentServices,
              RESOLVED_CLIENT_ENTRY_ID,
            );
            if (!services) this.error('The document-services runtime entry does not resolve.');
            runtime.documentServicesId = services.id;
          }
        },
      },
      // #1836: the bundler's own per-module identity channel. Vite/Rollup
      // ids are POSIX on every platform, while the resolver can answer a
      // native-separator form (win32 `fileURLToPath`); capturing the ids the
      // graph was actually built with lets the document-services closure
      // cross from the resolver form to the exact graph id instead of
      // walking a key the graph does not carry.
      moduleParsed(info) {
        parsedModuleIds.push(info.id);
      },
      async buildEnd(error) {
        if (error) return;
        for (const activation of activationModules.values()) {
          if (!activation.direct || !packageSpecifiers.has(activation.modulePath)) continue;
          const facadeId = islandModuleIds.get(activation.modulePath)!;
          const providerId = await resolvePackageIslandProvider(
            this.getModuleInfo(facadeId),
            activation.constructorExports,
            async (source, importer) => {
              const resolved = await this.resolve(source, importer);
              if (!resolved || resolved.external) return undefined;
              const info = this.getModuleInfo(resolved.id);
              return info ? { id: info.id, exportNames: info.exports } : undefined;
            },
          );
          if (providerId === undefined) continue;
          islandModuleIds.set(activation.modulePath, providerId);
          directActivationSources.add(providerId);
        }
        if (runtime.identity === null || runtime.documentServicesId === undefined) return;
        runtime.identity = {
          ...runtime.identity,
          documentServices: documentServiceModuleIds(
            runtime.documentServicesId,
            (id) => this.getModuleInfo(id),
            parsedModuleIds,
          ),
        };
      },
    },
    // The browser-entry module-graph observer (M10-P1 evidence, REPORT-ONLY):
    // it reads the emitted bundle and writes
    // dist/client/.vite/oe-browser-entry-graph.json. It has no hook that can
    // change the graph and no failure path that fails the build; the
    // The Beta1 tools reduction retired the standalone checker; artifact
    // fixtures still read this report-only graph.
    browserEntryGraphPlugin({
      root,
      outDir: clientOutDir,
      base: clientBase,
      workspaceRoot: findBuildWorkspaceRootOrUndefined(root) ?? root,
      clientEntryModuleId: RESOLVED_CLIENT_ENTRY_ID,
      getElementPackageRoot: () => runtime.identity?.packageRoot ?? null,
      // Only the islands that actually enter the client bundle. A
      // `hydrate: 'none'` island is SSR-only by design — the generated entry
      // emits no import for it, so its module is absent from the emitted
      // chunks by construction. Handing it to the
      // island-attribution pass would be a category error, not a missing
      // module: the writer's `island-chunk-unresolved` contract stays
      // fail-closed for islands that SHOULD be there.
      islands: [...activationModules].flatMap(([id, activation]) =>
        activation.tags.map((tag) => ({
          tag,
          specifier: activation.modulePath,
          strategy: activation.strategy,
          activationModuleId: '\0' + id,
        })),
      ),
      islandModuleIds,
    }),
  ];
}

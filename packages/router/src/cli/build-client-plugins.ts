// Module split (ADR-0189): this module owns the client build's ADAPTERS — the Vite/Rollup plugin surfaces mounted into the inline client build: the virtual client entry, the activation-chunk emission, the island identity resolution pass, the preact-render-to-string exclusion, and the report-only browser-entry-graph observer. They are the seam between the build stages and the bundler, so they stay together; the boundary is that no plugin here decides what to build — it only adapts the prepared state to bundler hooks.
/**
 * @openelement/router - CLI: Client Island Build — bundler adapters
 *
 * Extracted from `cli/build-client.ts` (1698 lines) by the Alpha18 size pass:
 * the build stage is unchanged, only its module boundary moved.
 */
import type { PluginOption } from 'vite';
import {
  DOCUMENT_ISLANDS_RUNTIME_SPECIFIER,
  ELEMENT_DOCUMENT_SERVICES_RUNTIME_SPECIFIER,
  REGISTER_ISLAND_RUNTIME_SPECIFIER,
  registerIslandRuntime,
  resolveElementDocumentServicesModule,
} from '../vite/internal/ssg/entry-client-codegen.ts';
import {
  RESOLVED_CLIENT_ENTRY_ID,
  VIRTUAL_CLIENT_ENTRY_ID,
} from '../vite/internal/ssg/client-entry-virtual-id.ts';
export { RESOLVED_CLIENT_ENTRY_ID, VIRTUAL_CLIENT_ENTRY_ID };
import { ISLAND_ACTIVATION_PREFIX } from '../vite/internal/ssg/document-island-catalogue.ts';
import { VIRTUAL_RUNTIME_SPECIFIERS } from '../vite/internal/ssg/entry-generators.ts';
import {
  ELEMENT_RUNTIME_ENTRY_SPECIFIER,
  documentServiceModuleIds,
  resolveElementRuntimeIdentity,
} from '../vite/internal/element-runtime-chunk.ts';
import { resolvePackageIslandProvider } from '../vite/internal/package-island-provider.ts';
import { browserEntryGraphPlugin } from '../vite/internal/browser-entry-graph.ts';
import { findBuildWorkspaceRootOrUndefined } from '../vite/workspace-alias.ts';
import type { ClientBuildState } from './build-client-setup.ts';

export interface ClientBuildPluginsInput {
  readonly root: string;
  readonly clientOutDir: string;
  readonly clientBase: string;
  readonly activationModules: ClientBuildState['activationModules'];
  readonly activationReferences: ClientBuildState['activationReferences'];
  readonly activationFiles: ClientBuildState['activationFiles'];
  readonly directActivationSources: ClientBuildState['directActivationSources'];
  readonly islandModuleIds: ClientBuildState['islandModuleIds'];
  readonly parsedModuleIds: ClientBuildState['parsedModuleIds'];
  readonly packageSpecifiers: ClientBuildState['packageSpecifiers'];
  readonly declaredIslandSpecifiers: ClientBuildState['declaredIslandSpecifiers'];
  readonly entryHasClientJs: boolean;
  readonly runtimeState: ClientBuildState['runtimeState'];
  readonly buildClientEntryCode: ClientBuildState['buildClientEntryCode'];
}

/** The bundler-adapter plugin list, in the order the identity/emission passes require. */
export interface ClientRuntimeModulePaths {
  readonly documentIslands: string;
  readonly scheduler: string;
  readonly enhance: string;
}

/** The bundler-adapter plugin list, in the order the identity/emission passes require. */
export function createClientBuildPlugins(
  input: ClientBuildPluginsInput,
  runtimeModules: ClientRuntimeModulePaths,
): PluginOption[] {
  const {
    root,
    clientOutDir,
    clientBase,
    activationModules,
    activationReferences,
    activationFiles,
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
        if (id === DOCUMENT_ISLANDS_RUNTIME_SPECIFIER) return runtimeModules.documentIslands;
        // #868: the client runtimes resolve to their real source modules,
        // so they typecheck, bundle and minify like any other module.
        if (id === VIRTUAL_RUNTIME_SPECIFIERS.scheduler) {
          return runtimeModules.scheduler;
        }
        if (id === VIRTUAL_RUNTIME_SPECIFIERS.enhance) {
          return runtimeModules.enhance;
        }
        // The generated entry reaches document services
        // through a stable virtual id (so the emitted entry text is
        // machine-independent); the selector and its one resolution rule
        // live together in entry-client-codegen.ts.
        const documentServices = resolveElementDocumentServicesModule(id);
        if (documentServices !== null) return documentServices;
        return null;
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
          activationReferences.set(
            id,
            this.emitFile({
              type: 'chunk',
              id,
              name: `${activation.direct ? 'island' : 'activate'}-${activation.tags[0]}`,
              preserveSignature: 'strict',
            }),
          );
        }
      },
      generateBundle(_options, bundle) {
        for (const [id, reference] of activationReferences) {
          const file = this.getFileName(reference);
          const css = new Set<string>();
          const seen = new Set<string>();
          const collectStyles = (name: string): void => {
            if (seen.has(name)) return;
            seen.add(name);
            const item = bundle[name];
            if (item?.type !== 'chunk') return;
            for (const dependency of item.imports) collectStyles(dependency);
            for (const sheet of item.viteMetadata?.importedCss ?? []) css.add(sheet);
          };
          collectStyles(file);
          activationFiles.set(id, { file, css: [...css] });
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
          // #1544: resolve the Element package identity before chunk grouping.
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
                `element-runtime chunk cannot be grouped`,
            );
          }
          if (entryHasClientJs) {
            const services = await this.resolve(
              ELEMENT_DOCUMENT_SERVICES_RUNTIME_SPECIFIER,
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
    // `tools/repo/check-browser-entry-graph.ts` checker judges the artifact.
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

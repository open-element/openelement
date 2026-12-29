import {
  adapterPageMatcher,
  directPagePlugin,
  isDirectPageFile,
} from '../vite/internal/page-source.ts';
/**
 * @openelement/router - CLI: Client Island Build — inline Vite configuration
 *
 * Extracted from `cli/build-client.ts` (1698 lines) by the Alpha18 size pass:
 * the build stage is unchanged, only its module boundary moved.
 */
import type { InlineConfig, PluginOption } from 'vite';
import { REGISTER_ISLAND_RUNTIME_SPECIFIER } from '../vite/internal/ssg/entry-client-codegen.ts';
import {
  elementRuntimeSingleCopyPlugin,
  isDocumentServiceModule,
  isElementRuntimeModule,
} from '../vite/internal/element-runtime-chunk.ts';
import { packageIslandChunkName } from '../vite/client-asset-manifest.ts';
import { compiledElementPlugin } from '@openelement/compiler';
import { type CompilerProject, compilerProjectOf } from '../vite/internal/compiler-project.ts';
import { browserEntryBoundaryPlugin } from '../vite/internal/browser-entry-boundary.ts';
import { recipeModuleGraphPlugin } from '../vite/internal/recipe-module-graph-plugin.ts';
import {
  resolveViteServerComponentSource,
  serverComponentAdmissionTags,
} from '../vite/internal/server-component-host.ts';
import { serverRenderedStyleEdgesPlugin } from '../vite/internal/style-assets-server-edges.ts';
import { findBuildWorkspaceRootOrUndefined } from '../vite/workspace-alias.ts';
import { CHUNK_SIZE_WARNING_LIMIT_KB } from '../vite/internal/paths.ts';
import { RESOLVED_CLIENT_ENTRY_ID, VIRTUAL_CLIENT_ENTRY_ID } from './build-client-plugins.ts';
import type { ClientBuildState } from './build-client-setup.ts';
export type ViteBuildOptionsWithManifest = NonNullable<InlineConfig['build']> & {
  manifest?: boolean;
};

export type ViteInlineConfigWithManifest = Omit<InlineConfig, 'build'> & {
  build?: ViteBuildOptionsWithManifest;
};

// Production browser bundles omit diagnostic prose and allocation probes.
export const clientRuntimeDefines = {
  OE_RUNTIME_MESSAGES: 'false',
  OE_RUNTIME_PROBE: 'false',
};

/** Build the inline client Vite config from the prepared build state. */
export function createClientBuildConfig(
  state: ClientBuildState,
  clientPlugins: readonly PluginOption[],
  project?: CompilerProject,
): ViteInlineConfigWithManifest {
  const {
    ctx,
    root,
    islandsDir,
    serializedAlias,
    seeds,
    scanSources,
    styleAssetEmission,
    candidateRegistry,
    recipeModuleGraph,
    recipeModuleWorkspaceRoot,
    recipePlan,
    generatedElementSite,
    directActivationSources,
    packageDeclIdentities,
    hasClientIslands,
    clientBase,
    clientOutDir,
    noExternalPatterns,
    runtimeState,
    styleGraphPlugins,
    styleSheetPlugins,
  } = state;

  const compiler = compiledElementPlugin({
    // Phase 2 builds browser-only island and recipe chunks; server SSR
    // producers and host wrappers are dead code in the document bundle.
    clientBundle: true,
    // Linked workspace packages sit outside the project root; without the
    // workspace anchor their absolute ids would land in the source maps.
    workspaceRoot: findBuildWorkspaceRootOrUndefined(root),
    // This build's own class-candidate registry (defect C): the transform's
    // write path and the discovery pass share exactly this instance, and no
    // other build's facts can reach it. The view guards the package-
    // component facts (A18-04 I2).
    candidates: candidateRegistry,
    // The server function component lane (alpha15): route modules whose
    // class-lane compile declines compile into `__h`/`__t`/`__ssr`
    // constructors through the same transform — the client build must
    // lower them exactly as the dev and SSG hosts do, or the route
    // module would ship authored JSX.
    resolveServerComponentModule: (specifier, _importer, resolve) =>
      resolveViteServerComponentSource(specifier, resolve),
    // The union the entry's SSR registry carries (renderable islands plus
    // static compiled components): a function page's nested host rides
    // `__ssr` under exactly the tags the render can expand.
    compiledTags: serverComponentAdmissionTags(
      ctx.phase1.staticComponents,
      ctx.phase1.ssrAdmissionPlan?.renderableTags,
    ),
    // The generated Native Custom Element site (M09-1b): an island file
    // whose tag the island pipeline already decided admits the lane, so a
    // local default-exported function component ships as a real
    // constructor for the existing entry-driven registration. The same
    // resolver is the dev host's and the SSG host's (one tag source), and
    // the recipe scan's root-kind fact reads the SAME closure.
    // A18-04 I3: the site fact plus a client-only shadow island's composed
    // package sheets (its only delivery is the emitted import + adoption).
    generatedElementSite: recipePlan.siteWithPackageStyles(generatedElementSite),
    // ADR-0185 D-1/D-2 (PR2 B4): the recipe module set + the parent-side
    // resolver derived from the `buildStart` import-graph scan. Both read the
    // holder the scan plugin above fills before any module is transformed;
    // with no facts (a build with no islands) the lanes keep their pre-slice
    // bytes and refusals.
    generatedRecipeModule: (moduleId) => recipeModuleGraph.current?.modules.get(moduleId) ?? null,
    generatedComponentModule: (specifier, importer) =>
      recipeModuleGraph.current?.resolve(specifier, importer) ?? null,
  });

  const mountedProject = compilerProjectOf(compiler);
  if (project !== undefined) mountedProject.adoptProjectFrom(project);

  const clientConfig: ViteInlineConfigWithManifest = {
    configFile: false,
    root,
    base: `${clientBase}client/`,
    logLevel: 'warn',
    // The island bundle is a build-stage artifact, not a second copy of the
    // app's static files: copying public/ here would publish every static
    // asset under a second URL (`/client/openelement-mark.svg` beside
    // `/openelement-mark.svg`), byte-identical and differently cached. The
    // outer build already copies public/ into dist/, and the SSR bundle build
    // sets the same flag for the same reason (cli/build-ssg.ts).
    publicDir: false,
    // #1546: production bundles strip the element runtime's authored error
    // prose to its stable codes (element's protocol/errors.ts seam). Dev
    // builds never inject this, so dev keeps the full messages.
    define: clientRuntimeDefines,
    // JSX automatic runtime must be configured in the internal
    // viteBuild() call — configFile:false means user's vite.config.ts is
    // NOT read. Without this, the oxc transform falls back to the react
    // jsx-runtime import, producing {type, props, $$typeof} objects that
    // OpenElement does not recognize (causes [object Object] rendering).
    oxc: {
      jsx: {
        runtime: 'automatic',
        importSource: '@openelement/element',
      },
    },
    build: {
      outDir: clientOutDir,
      // The outer build owns cleanup. This directory can already contain its public assets.
      emptyOutDir: false,
      chunkSizeWarningLimit: CHUNK_SIZE_WARNING_LIMIT_KB,
      minify: 'oxc',
      manifest: true,
      modulePreload: {
        // Response hints already select eager runtime imports. The activation
        // file fetches its own JS through the native module graph; Vite keeps
        // the stylesheet dependencies independently of this JS-only filter.
        resolveDependencies: (_file, deps, { hostId }) =>
          hostId.startsWith('islands/client-') || hostId.startsWith('islands/activate-')
            ? []
            : deps,
      },
      rollupOptions: {
        // Workers have separate Rolldown options and no native HTMLElement.
        transform: { define: { OE_DOCUMENT_CLIENT_BUILD: 'true' } },
        input: { client: VIRTUAL_CLIENT_ENTRY_ID },
        output: {
          format: 'esm',
          entryFileNames: 'islands/[name]-[hash].js',
          chunkFileNames: 'islands/[name]-[hash].js',
          // Keep shared direct imports of the document entry out of lazy
          // island groups. The bundler supplies their IDs, including virtual
          // modules injected for nested dynamic imports.
          codeSplitting: {
            groups: [
              {
                // Small helpers shared by the entry, lazy island chunks and the
                // direct element runtime: capability registration, the capture
                // replay hook and Vite's dynamic-import preload helper. Keeping
                // them in one bootstrap chunk means lazy island closures never
                // pull the scheduler or document services.
                name(id) {
                  if (
                    id === '\0' + REGISTER_ISLAND_RUNTIME_SPECIFIER ||
                    id.includes('vite/preload-helper') ||
                    /\/internal\/compiled\/runtime\/pre-upgrade-replay-hook\./.test(id)
                  ) {
                    return 'element-bootstrap';
                  }
                  return null;
                },
                priority: 110,
              },
              {
                name(id, graph) {
                  const importers = graph.getModuleInfo(id)?.importers;
                  if (
                    importers &&
                    importers.length > 1 &&
                    importers.includes(RESOLVED_CLIENT_ENTRY_ID)
                  )
                    return 'document-shared';
                  if (isDocumentServiceModule(id, runtimeState.identity)) {
                    return hasClientIslands ? 'document-shared' : 'element-document-services';
                  }
                  return null;
                },
                priority: 100,
              },
              {
                name(id: string) {
                  return id.includes('/runtime/claim-pass.') ? 'element-claim-pass' : null;
                },
                priority: 42,
              },
              {
                // Keep every shared Element runtime module in ONE chunk while
                // leaving optional per-feature Element modules outside it: the
                // lazy claim-recovery entry stays its own dynamic chunk, and
                // context/keyed-list support loads only for islands that use
                // it, so unrelated islands never pay for those features. One
                // stream shares compression context across the class/property
                // runtime, claim helpers and delivery guards, and lazy island
                // closures depend on one small runtime file.
                name(id: string) {
                  if (
                    id.includes('/generated-element/claim-recovery.') ||
                    id.includes('/generated-element/context.') ||
                    id.includes('/generated-element/direct-shadow.') ||
                    id.includes('/generated-element/direct-shadow-root.') ||
                    id.includes('/generated-element/direct-driver.') ||
                    id.includes('/generated-element/direct-common.') ||
                    id.includes('/runtime/claim-pass.') ||
                    id.includes('/generated-element/direct-light.') ||
                    id.includes('/generated-element/direct-projection.') ||
                    id.includes('/generated-element/driver-ownership.') ||
                    id.includes('/generated-element/direct-shadow-recipe.') ||
                    id.includes('/generated-element/direct-light-recipe.') ||
                    id.includes('/generated-element/direct-recipe.') ||
                    id.includes('/generated-element/direct-scalar-shadow-root.') ||
                    id.includes('/generated-element/direct-scalar-light.') ||
                    id.includes('/compiled/first-error.') ||
                    id.includes('/generated-element/direct-scalar-shadow.') ||
                    id.includes('/generated-element/direct-styles.') ||
                    id.includes('/generated-element/direct-sync.') ||
                    id.includes('/runtime/dom-write-optional.') ||
                    id.includes('/runtime/dom-write-ns.') ||
                    id.includes('/runtime/claim-when-markers.') ||
                    id.includes('/runtime/context.') ||
                    id.includes('/internal/core/signal-context.') ||
                    id.includes('/runtime/each-reconcile.')
                  ) {
                    return null;
                  }
                  return isElementRuntimeModule(id, runtimeState.identity)
                    ? 'element-runtime'
                    : null;
                },
                priority: 41,
              },
              {
                // Keep Lit T2 hydration support separate from the T0 `lit`
                // chunk so T0-only pages never pay for SSR hydrate support,
                // while T2 islands share one tiny hydrate chunk.
                name(id: string) {
                  if (
                    id.includes('/@lit-labs/ssr-client/') ||
                    /\/(?:packages|@openelement)\/router\/src\/lit-hydrate\./.test(id)
                  ) {
                    return 'lit-hydrate';
                  }
                  return null;
                },
                priority: 55,
              },
              {
                // Keep Lit runtime packages in one shared chunk across
                // heterogeneous Lit T0/T2 islands instead of folding them into
                // whichever island chunk Rolldown visits first.
                name(id: string) {
                  if (
                    id.includes('/lit/') ||
                    id.includes('/@lit/') ||
                    id.includes('/lit-html/') ||
                    id.includes('/lit-element/')
                  ) {
                    return 'lit';
                  }
                  return null;
                },
                priority: 50,
              },
              {
                // Keep third-party `node_modules` modules shared across multiple
                // islands in a single common vendor chunk without coupling
                // `@openelement/router` to any specific third-party library name.
                name(id: string, graph) {
                  if (
                    id.includes('/node_modules/') &&
                    !id.includes('/@openelement/') &&
                    (graph.getModuleInfo(id)?.importers.length ?? 0) > 1
                  ) {
                    return 'vendor-shared';
                  }
                  return null;
                },
                priority: 45,
              },
              {
                // Keep shared non-island helpers (protocol error codes, router
                // authoring helpers, shared package contracts such as
                // theme-contract) out of individual island chunks so unrelated
                // islands never cross-import another island chunk.
                name(id: string) {
                  if (directActivationSources.has(id)) return null;
                  if (id.includes(`/${islandsDir}/`)) return null;
                  if (packageIslandChunkName(id, packageDeclIdentities()) !== undefined) {
                    return null;
                  }
                  if (
                    /\/(?:packages|@openelement)\/protocol\/src\/(?:errors|forbidden-sinks|framework|island|part-program)\./.test(
                      id,
                    ) ||
                    /\/(?:packages|@openelement)\/router\/src\/(?:index|authoring|config|internal\/(?:error-codes|island-|control-characters))/.test(
                      id,
                    ) ||
                    id.includes('/theme-contract.')
                  ) {
                    return 'shared-contracts';
                  }
                  return null;
                },
                priority: 40,
              },
              {
                name(id: string) {
                  // Force preact + preact/hooks into a single chunk so the
                  // shared options object is not duplicated across chunks
                  // (which breaks hooks).
                  if (directActivationSources.has(id)) return null;
                  if (id.includes('node_modules/preact') || id.includes('/preact/')) {
                    return 'preact';
                  }
                  // Document activations already have explicit lazy edges. A
                  // recursive manual group can pull shared helpers into a host
                  // chunk, forcing unrelated pages to fetch its code and CSS.
                  if (state.catalogue === 'document') return null;
                  if (id.includes(`/${islandsDir}/`)) {
                    // Extension list contract: mirrors
                    // resolve.extensions below and scanIslands
                    // (ts/tsx/js/jsx), so every island module id matches
                    // and gets the `island-` prefix.
                    const match = id.match(/\/([^/]+)\.(ts|tsx|js|jsx)$/);
                    if (match) return `island-${match[1]}`;
                  }
                  // #1471: package islands group by the actual module id
                  // the asset manifest joins on — zero matches and
                  // ambiguous matches fail the build, never a substring
                  // first-hit. A group's "no opinion" answer is null.
                  return packageIslandChunkName(id, packageDeclIdentities()) ?? null;
                },
                priority: 0,
              },
            ],
          },
        },
      },
    },
    resolve: {
      alias: serializedAlias,
      // The browser-client resolve policy the outer resolved config carries
      // (captured in the open plugin's configResolved). Empty conditions and
      // an unset preserveSymlinks mean "nothing to override" and this build
      // supplies Vite's own client defaults.
      ...(ctx.phase1.clientResolveConditions.length > 0
        ? { conditions: [...ctx.phase1.clientResolveConditions] }
        : {}),
      ...(ctx.phase1.clientPreserveSymlinks ? { preserveSymlinks: true } : {}),
      dedupe: ['preact'],
    },
    // The client build discovers styles used by server-rendered modules too.
    // Set the orders on the environments themselves. Vite prepends an explicit
    // top-level extension list to both environment lists.
    environments: {
      ...(ctx.phase1.clientResolveExtensions === undefined
        ? {}
        : { client: { resolve: { extensions: ctx.phase1.clientResolveExtensions } } }),
      ...(ctx.phase1.ssrResolveExtensions === undefined
        ? {}
        : { ssr: { resolve: { extensions: ctx.phase1.ssrResolveExtensions } } }),
    },
    ssr: {
      noExternal: (noExternalPatterns.length > 0 ? noExternalPatterns : undefined) as
        | (string | RegExp)[]
        | undefined,
    },
    plugins: [
      // The browser entry's Node boundary (TPL-01, fail closed): the client
      // graph — the generated entry, every island, and everything they import
      // transitively — may not reach a `node:*` builtin. Vite's browser
      // resolver would otherwise replace the import with an empty module and
      // keep the build green, so the failure would only surface in the
      // browser. Registered first and `enforce: 'pre'` so it sees the raw
      // specifier before the core resolver rewrites it.
      browserEntryBoundaryPlugin(),
      directPagePlugin(
        () => root,
        () => ctx.phase3.routesDir,
        {
          // Adapter virtual page modules live outside routesDir: lower them
          // with the same direct-page transform the phase-1 scan applied.
          isAdapterPage: adapterPageMatcher(ctx.phase1.adapterPageModuleIds),
        },
      ),
      // The engine's graph half (stage 2B): the document entry module and the
      // official peer that compiles it, both inert until the entry is reached.
      ...styleGraphPlugins,
      // ADR-0185 D-1/D-2: the authoritative cross-module recipe module set for
      // this build. Mounted before the two passes below — Vite runs every
      // `buildStart` hook before the first `transform`, so the facts the
      // compiler plugin's options read are complete when the first island is
      // compiled.
      recipeModuleGraphPlugin({
        root,
        ...(recipeModuleWorkspaceRoot === undefined
          ? {}
          : { workspaceRoot: recipeModuleWorkspaceRoot }),
        host: recipeModuleGraph,
        project: mountedProject,
        // DUP-02: the recipe walk shares this build pass's ONE source/parse
        // memo with the reachability and style-discovery walks.
        ...(scanSources === undefined ? {} : { sources: scanSources }),
        islandSeeds: recipePlan.seeds,
        onScan: recipePlan.join,
      }),
      // S-C1.4 (#1609) + defect B: the sources the SERVER renders are part of the
      // same asset build. The pass walks their static module graph through this
      // build's resolver, asks the compiler for each module's admission facts —
      // the authored `.css` edges AND the statically admitted class candidates
      // (defect B) — and registers both. It is mounted FIRST of the two
      // consumers: its `buildStart` discovery must complete before the
      // component stylesheet below compiles from those candidates. The walk hands
      // its sheets to the same emission plugin further down — so a server-only sheet is emitted,
      // hashed and named exactly like an island's, and no server-only
      // JavaScript enters any client bundle.
      serverRenderedStyleEdgesPlugin(
        ctx,
        seeds,
        styleAssetEmission,
        candidateRegistry,
        // Admission is the scanned manifests (explicit and scan-derived alike):
        // the discovery pass uses the list to tell the app when a component
        // package it merely IMPORTS is not delivered. See the plugin's
        // parameter note.
        (ctx.phase1.packageManifests ?? []).map((manifest) => manifest.packageName),
        // Under AUTO the scan owns the unadmitted-package report (it knows the
        // derived set and the manifest-less owners directly); the walk-based
        // report is the manual-mode boundary.
        ctx.phase1.packageAdmissionMode ?? 'auto',
        // The tags the server function component lane routes nested hosts
        // through `__ssr` with: the admission plan's renderable islands plus
        // the static compiled components — the union the SSR registry carries.
        serverComponentAdmissionTags(
          ctx.phase1.staticComponents,
          ctx.phase1.ssrAdmissionPlan?.renderableTags,
        ),
        // B5/F5 + BL-10: the style discovery walks the same generated islands
        // and shared children this build transforms, so give it the SAME
        // authoritative resolver AND recipe role set (its `buildStart` ran first).
        () => recipeModuleGraph.current?.resolve ?? null,
        () => recipeModuleGraph.current?.modules ?? null,
        mountedProject,
        scanSources,
        generatedElementSite,
        (file) => isDirectPageFile(file, root, ctx.phase3.routesDir),
      ),
      // The engine's sheet half: it sits AFTER the discovery pass, so its
      // `buildStart` compile reads the candidates that pass registered — never
      // gated on a pre-build candidate count, which is exactly what the
      // aliased-reachability defect made wrong: the sheet emits when this build
      // DISCOVERED candidates (a candidate-less build emits nothing). Absent
      // (not inert) when no plan exists, so an unselected engine is never
      // imported.
      ...styleSheetPlugins,
      // The compiler is part of the official client build path. The outer
      // open:core hook covers normal Vite transforms; this inline build owns
      // its own plugin list and must use the same transform exactly once.
      // Island modules carry the island delivery policy statement; the
      // compiler admits it only through the injected descriptor (the router
      // build is the only host that can produce island modules).
      compiler,
      // intercepts the compiled modules' authored `.css` imports before
      // vite's CSS plugin, emits the real `.css` assets, and hands the sheet
      // adapters back to the module graph.
      styleAssetEmission,
      // #1544 / ADR-0186 F5: ONE @openelement/element package root in the
      // client graph. The emitted-chunk guards below prove the runtime the
      // generated entry imports is homed in the shared chunk; this hook runs
      // on the PARSED graph, so a package that vendored a nested runtime copy
      // is refused before any output is written instead of shipping a second
      // runtime instance. A graph with one root (or none) passes untouched.
      elementRuntimeSingleCopyPlugin(),
      // The bundler adapters (virtual entry, activation emission, island
      // identity resolution, graph observer) — the build-stage seam module.
      ...clientPlugins,
    ],
  };
  return clientConfig;
}

// Module split (ADR-0189): this module owns the client build's SETUP stage — the one place the build context is read: the style plan and its engine integration, the class-candidate registry, the reachable/renderable island selection, the generated entry's island list, the cross-module recipe facts and this build's emission state. Everything downstream (config, plugins, manifests) is a reader of the state object this stage returns; the boundary is that no Vite config or plugin is constructed here.
/**
 * @openelement/router - CLI: Client Island Build — build-context preparation
 *
 * Extracted from `cli/build-client.ts` (1698 lines) by the Alpha18 size pass:
 * the build stage is unchanged, only its module boundary moved.
 */
import process from 'node:process';
import { resolve } from 'pathe';
import type { PluginOption } from 'vite';
import {
  clearStyleRequests,
  createClassCandidateRegistry,
  stableModuleId,
} from '@openelement/compiler';
import type { ClientAssetManifest } from '@openelement/protocol/client-assets';
import type { IslandDecl } from '@openelement/protocol/ssg';
import type { StyleAssetRecord } from '../vite/internal/style-assets.ts';
import { clientStyleAssetPlugin } from '../vite/internal/style-assets.ts';
import { createLogger } from '@openelement/element';
import type { OpenElementBuildContext } from '../vite/build-context.ts';
import { clientEntryHasClientJs, generateClientEntry } from '../vite/internal/ssg/index.ts';
import { buildClientIslandEntries } from '../vite/internal/ssg/client-island-entries.ts';
import { createIslandActivationModules } from '../vite/internal/ssg/entry-client-codegen.ts';
import type { ClientIslandDeliveryEntry } from '../vite/internal/ssg/delivery.ts';
import type { ClientAssetIslandInput } from '../vite/client-asset-manifest.ts';
import type { ElementRuntimeIdentity } from '../vite/internal/element-runtime-chunk.ts';
import { DEFAULT_ISLANDS_DIR, DEFAULT_OUT_DIR } from '../vite/internal/paths.ts';
import type { ModuleWalkResolver } from '../vite/internal/module-graph-walk.ts';
import type { ModuleScanSources } from '../vite/internal/scan-module-sources.ts';
import { stylePlanForApp } from '../vite/internal/style-plan.ts';
import { createStyleBuildIntegration } from '../vite/internal/style-provider.ts';
import { guardPackageComponentClassCandidates } from '../vite/internal/package-class-candidates.ts';
import {
  createGeneratedElementSiteResolver,
  collectPackageIslandModuleSites,
} from '../vite/generated-element-site.ts';
import { findBuildWorkspaceRootOrUndefined } from '../vite/workspace-alias.ts';
import { sortAliasEntries } from '../vite/alias-utils.ts';
import { compilerBehaviorDeclarations } from '../vite/internal/ssg/client-admission.ts';
import {
  createRecipeModuleGraphHost,
  type RecipeModuleGraphHost,
} from '../vite/internal/recipe-module-graph-plugin.ts';
import {
  recipeIslandPlan,
  recipeIslandPlanEntries,
  type RecipeIslandPlan,
} from '../vite/internal/recipe-island-plan.ts';
import {
  deliveryTagsForLocal,
  deliveryTagsForPackage,
  findReachableIslandTags,
  packageIslandIdentity,
  removeClientDeliveryArtifacts,
  serverRenderedSeeds,
  type DeliveryIslandRecord,
  type ReachableSourceScan,
} from './build-client-graph.ts';
const log = createLogger('build-client');

export type ClientBuildResult = {
  manifest: ClientAssetManifest | null;
  files: string[];
  runtimePreloads?: ReadonlyMap<string, readonly string[]>;
};

/** The mutable runtime-identity facts the identity plugin fills and the chunk/manifest readers consume. */
export interface ClientRuntimeIdentityState {
  identity: ElementRuntimeIdentity | null;
  documentServicesId: string | undefined;
}

export interface ClientBuildState {
  readonly ctx: OpenElementBuildContext;
  readonly root: string;
  readonly outDir: string;
  readonly islandsDir: string;
  readonly localIslands: readonly string[];
  readonly localIslandFiles: readonly string[];
  readonly packageIslandDecls: readonly IslandDecl[];
  readonly compilerBehaviorDecls: readonly IslandDecl[];
  readonly serializedAlias: ReturnType<typeof sortAliasEntries>;
  readonly enhancedForms: boolean;
  readonly stylePlan: ReturnType<typeof stylePlanForApp>;
  readonly shadowCandidateRegistry: ReturnType<typeof createClassCandidateRegistry>;
  readonly walkedSources: Map<string, string>;
  readonly componentSheetCandidates: () => readonly string[];
  readonly documentCandidates: () => readonly string[];
  readonly styleIntegration: Awaited<ReturnType<typeof createStyleBuildIntegration>> | undefined;
  readonly isSourceExtractingProvider: boolean | undefined;
  readonly reachableScan: ReachableSourceScan;
  /** Pass-scoped scan sources shared by this build's discovery walks (DUP-02). */
  readonly scanSources: ModuleScanSources | undefined;
  readonly seeds: ReturnType<typeof serverRenderedSeeds>;
  readonly hasServerRenderedRoots: boolean;
  readonly selectedLocalTags: string[];
  readonly selectedLocalFiles: string[];
  readonly selectedPackageDecls: readonly IslandDecl[];
  readonly selectedCompilerBehaviorDecls: readonly IslandDecl[];
  readonly islandEntries: ClientIslandDeliveryEntry[];
  readonly entryHasClientJs: boolean;
  readonly hasClientIslands: boolean;
  readonly styleOnlyEmission: boolean;
  readonly islandModuleIds: Map<string, string>;
  readonly declaredIslandSpecifiers: string[];
  readonly runtimeState: ClientRuntimeIdentityState;
  readonly parsedModuleIds: string[];
  readonly clientAssetIslands: ClientAssetIslandInput[];
  readonly packageDeclIdentities: () => { tagName: string; identity: string }[];
  readonly packageSpecifiers: Set<string>;
  readonly activationModules: ReturnType<typeof createIslandActivationModules>;
  readonly activationReferences: Map<string, string>;
  readonly activationFiles: Map<string, { file: string; css: string[] }>;
  readonly directActivationSources: Set<string>;
  readonly buildClientEntryCode: () => string;
  readonly recipeModuleGraph: RecipeModuleGraphHost;
  readonly recipeModuleWorkspaceRoot: string | undefined;
  readonly candidateRegistry: ReturnType<typeof guardPackageComponentClassCandidates>;
  readonly generatedElementSite: ReturnType<typeof createGeneratedElementSiteResolver>;
  readonly recipePlan: RecipeIslandPlan;
  readonly noExternalPatterns: (
    | string
    | RegExp
    | { __type: 'RegExp'; source: string; flags: string }
  )[];
  readonly clientOutDir: string;
  readonly clientBase: string;
  readonly styleGraphPlugins: readonly PluginOption[];
  readonly styleSheetPlugins: readonly PluginOption[];
  readonly styleAssetRecords: Map<string, StyleAssetRecord>;
  readonly styleAssetEmission: ReturnType<typeof clientStyleAssetPlugin>;
}

export type ClientBuildPreparation =
  | { readonly kind: 'skip'; readonly result: ClientBuildResult }
  | { readonly kind: 'build'; readonly state: ClientBuildState };

/** The build-side facts `prepareClientBuild` reads from its caller. */
export interface ClientBuildPreparationOptions {
  /** RK-11 bundler resolver (required for route/layout roots) + DUP-02 pass sources. */
  readonly resolve?: ModuleWalkResolver;
  readonly sources?: ModuleScanSources;
}

/**
 * Read the build context and decide whether this app has any client deliverable.
 * The stage is the original `buildClient()` preamble; its two shortcut paths
 * return `kind: 'skip'` with the same logged reason and artifact cleanup.
 */
export async function prepareClientBuild(
  ctx: OpenElementBuildContext,
  options: ClientBuildPreparationOptions = {},
): Promise<ClientBuildPreparation> {
  // the style-request registry's bookkeeping is this build's
  // lifetime — the SSR build clears and re-registers through its own
  // transforms, and a stale entry from an earlier build in this process must
  // never answer a request this build's graph did not produce. The clear runs
  // AFTER the server-rendered-edges read below, which asks the Phase 1 graph's
  // registrations whether this app owns server-only sheets at all (S-C2/S-12).
  const root = ctx.phase3.root || process.cwd();
  const outDir = ctx.phase3.outDir || DEFAULT_OUT_DIR;
  const islandsDir = ctx.phase3.islandsDir || DEFAULT_ISLANDS_DIR;
  const localIslands = ctx.phase1.islandTagNames || [];
  const localIslandFiles = ctx.phase1.islandFiles || [];
  const packageIslandDecls = ctx.phase1.packageIslandDecls || [];
  const compilerBehaviorDecls = compilerBehaviorDeclarations(
    ctx.phase1.staticComponents,
    ctx.phase3.upgradeStrategy,
  );

  // Aliases pre-generated by createOpenPlugin() and stored in ctx
  const resolveAlias = ctx.phase1.userResolveAlias;
  // #709: shared specificity sort with alias-utils.ts (single implementation).
  const serializedAlias = sortAliasEntries(
    resolveAlias
      ? Array.isArray(resolveAlias)
        ? resolveAlias.map((a) => ({
            find: a.find,
            replacement: a.replacement,
          }))
        : Object.entries(resolveAlias).map(([find, replacement]) => ({ find, replacement }))
      : [],
  );

  // #569: an island-free app with data-open-enhance forms still needs the
  // client entry — it carries the form-enhancement layer.
  const enhancedForms = (ctx.phase1.cachedRoutes ?? []).some(
    (route) => route.type === 'page' && route.hasEnhancedForms === true,
  );

  // The style entry (alpha15 S lane; demand is DECLARED): the pipeline exists
  // when the application declares it OR an admitted package declaration
  // requires/offers it. With no declaration at all nothing here resolves, no
  // peer is loaded, no entry is generated and no resource is emitted. A
  // declared `false` is authoritative and fails closed when an admitted
  // component requires the compile. Which ENGINE compiles it is the
  // application's own declaration (`tailwind` or `unocss`); see `style-plan`.
  const stylePlan = stylePlanForApp(ctx, root, ctx.options.tailwind, ctx.options.unocss);

  // The component stylesheet (alpha15 S lane): the compiler's shadow-root
  // class candidates compiled by the same official peer into one shared,
  // content-addressed asset. The generated client entry registers it globally;
  // the SSR build declares it as a marked `<link>` in the DSD templates of the
  // components whose classes were admitted.
  //
  // The candidates are discovered INSIDE this build, from the bundler-resolved
  // module graph (the server-rendered discovery pass below): the client graph
  // holds islands only, and an inventory assembled outside the build could not
  // see a component reached through a `package.json` imports subpath or a
  // configured alias — the silent loss of defect B. This build OWNS the
  // registry (defect C): it is created here, written by this build's transform
  // and discovery pass, read by this build's stylesheet emitter, and it never
  // sees another build's facts.
  const shadowCandidateRegistry = createClassCandidateRegistry();
  /**
   * The module texts this build's discovery walk read (id → source). The walk
   * already reads every server-rendered module to ask the compiler for its
   * admission facts; a provider that extracts candidates from SOURCE (UnoCSS)
   * consumes these through its own extractors, so the framework never
   * tokenizes anything itself. One writer (the discovery pass), one reader
   * (the selected provider's document compile).
   */
  const walkedSources = new Map<string, string>();
  const componentSheetCandidates = (): readonly string[] =>
    stylePlan ? shadowCandidateRegistry.all() : [];
  const documentCandidates = (): readonly string[] =>
    stylePlan ? shadowCandidateRegistry.allLight() : [];
  /**
   * The style engine this build selected, its plugins and its emission
   * records. Constructed once the plan exists; an unselected engine is never
   * imported, so it cannot reach this build or the browser bundle.
   */
  const styleIntegration =
    stylePlan === undefined
      ? undefined
      : await createStyleBuildIntegration({
          root,
          plan: stylePlan,
          unocss: ctx.options.unocss,
          componentSheetCandidates,
          documentCandidates,
          sources: () => walkedSources,
        });
  /**
   * Whether the selected engine reads its candidates from source. The module
   * texts the discovery walk reads are republished only for such an engine.
   */
  const isSourceExtractingProvider = styleIntegration?.provider.documentDelivery === 'generated';

  const localDeliveryTags = localIslands.flatMap((tagName) =>
    deliveryTagsForLocal(
      tagName,
      ctx.phase1.islandMeta[tagName] as Partial<DeliveryIslandRecord> | undefined,
    ),
  );
  const packageDeliveryTags = packageIslandDecls.flatMap(deliveryTagsForPackage);
  const compilerDeliveryTags = compilerBehaviorDecls.flatMap(deliveryTagsForPackage);
  const candidateTags = [
    ...new Set([...localDeliveryTags, ...compilerDeliveryTags, ...packageDeliveryTags]),
  ];
  const reachableScan = await findReachableIslandTags(ctx, root, outDir, candidateTags, {
    ...(options.resolve === undefined ? {} : { resolve: options.resolve }),
    ...(options.sources === undefined ? {} : { sources: options.sources }),
  });

  // The server-rendered roots this build must serve (S-C1.4). They are the
  // reason the emission stage runs even when the app has nothing to deliver to
  // the browser: a server-rendered component's authored `.css` edge is declared
  // by the SSR build as a URL, and the retired inline fallback is not an
  // answer. Without this term the zero-client-JS shortcuts below would return
  // before the client build and an app with no islands, no enhanced forms and
  // no Tailwind — but with server-rendered components that own sheets — would
  // emit no asset at all, failing the SSR build closed on every one of its
  // sheets (reproduced on the non-root-base fixture, S-C2/S-12).
  const seeds = serverRenderedSeeds(ctx, root, reachableScan.sourceFiles, {
    localTagNames: localIslands,
    localFiles: localIslandFiles,
    packageDecls: packageIslandDecls,
  });
  const hasServerRenderedRoots = seeds.files.length > 0 || seeds.specifiers.length > 0;
  // This build's own registry lifetime starts here.
  clearStyleRequests();

  if (
    localIslands.length === 0 &&
    packageIslandDecls.length === 0 &&
    compilerBehaviorDecls.length === 0 &&
    !enhancedForms &&
    !stylePlan &&
    !hasServerRenderedRoots
  ) {
    await removeClientDeliveryArtifacts(root, outDir);
    log.info('No islands found - zero client JS output');
    return { kind: 'skip', result: { manifest: null, files: [] } };
  }

  const reachableTags = reachableScan.tags;
  const selectedLocal = localIslands
    .map((tagName, index) => ({ tagName, index }))
    .filter(({ tagName }) =>
      deliveryTagsForLocal(
        tagName,
        ctx.phase1.islandMeta[tagName] as Partial<DeliveryIslandRecord> | undefined,
      ).some((deliveredTag) => reachableTags.has(deliveredTag)),
    );
  const selectedLocalTags = selectedLocal.map(({ tagName }) => tagName);
  const selectedLocalFiles = selectedLocal.map(
    ({ tagName, index }) => localIslandFiles[index] || `${tagName}.ts`,
  );
  const selectedPackageDecls = packageIslandDecls.filter((island) =>
    deliveryTagsForPackage(island).some((deliveredTag) => reachableTags.has(deliveredTag)),
  );
  const selectedCompilerBehaviorDecls = compilerBehaviorDecls.filter((island) =>
    deliveryTagsForPackage(island).some((deliveredTag) => reachableTags.has(deliveredTag)),
  );

  // Keep the post-processor and manifest inputs in lockstep with the exact
  // client entry. This also makes an unused declaration disappear from the
  // generated per-page manifests instead of leaving a false chunk reference.
  ctx.phase1.islandTagNames = selectedLocalTags;
  ctx.phase1.islandFiles = selectedLocalFiles;
  ctx.phase1.packageIslandDecls = selectedPackageDecls;
  ctx.phase1.compilerBehaviorDecls = selectedCompilerBehaviorDecls;

  // S-C2/S-12: an app with server-rendered sheets but nothing to deliver to
  // the browser still needs this build — for the emission stage alone. The
  // generated entry is the island-free placeholder (`generateClientEntry`), so
  // the build ships styles and no client JavaScript.
  //
  // Defect D: this shape is decided by the ENTRY's own runtime requirement, not
  // by which feature asked for the build. A Tailwind-enabled app with no islands
  // and no enhanced forms generates the same island-free (CSS-only) entry, so it
  // ships styles and no client JavaScript too — and the element-runtime chunk
  // guard must not demand a runtime module for an entry that never imports one.
  // The fact comes from the entry generator's own helper (below), so the guard,
  // the JS drop and the generated code cannot drift apart.

  if (
    selectedLocalTags.length === 0 &&
    selectedPackageDecls.length === 0 &&
    selectedCompilerBehaviorDecls.length === 0 &&
    !enhancedForms &&
    !stylePlan &&
    !hasServerRenderedRoots
  ) {
    await removeClientDeliveryArtifacts(root, outDir);
    log.info('No admitted reachable islands - zero client JS output');
    return { kind: 'skip', result: { manifest: null, files: [] } };
  }

  const totalIslands =
    selectedLocalTags.length + selectedCompilerBehaviorDecls.length + selectedPackageDecls.length;
  log.info(
    `Building client bundle for ${totalIslands} island(s)` +
      (enhancedForms ? ' + data-open-enhance form enhancement' : '') +
      '...',
  );

  // Generate client entry code (#951: entry list built by the shared helper,
  // identical to what the dev island client plugin serves).
  const islandEntries: ClientIslandDeliveryEntry[] = buildClientIslandEntries({
    root,
    islandsDir,
    islandTagNames: selectedLocalTags,
    islandFiles: selectedLocalFiles,
    islandMeta: ctx.phase1.islandMeta,
    packageIslandDecls: selectedPackageDecls,
    compilerBehaviorDecls: selectedCompilerBehaviorDecls,
    upgradeStrategy: ctx.phase3.upgradeStrategy,
  });

  const entryHasClientJs = clientEntryHasClientJs(islandEntries, { enhancedForms });
  const hasClientIslands = clientEntryHasClientJs(islandEntries);
  const styleOnlyEmission = !entryHasClientJs;
  if (styleOnlyEmission) {
    log.info('Island-free client entry - style-only client build, zero client JS');
  }

  // #1471: island identity comes from this build's own resolver. Each
  // admitted island's declared module specifier — local islands, package
  // islands and compiler behavior islands alike — is resolved ONCE through
  // the client build (the identity plugin's buildStart `this.resolve`, the
  // same plugin container, alias table and node_modules layout the generated
  // client entry's dynamic imports resolve through), and the resulting
  // module ids feed both the chunk grouping and the asset manifest join.
  // The map is ephemeral output of this build — not a registry and not a
  // second resolution source. Fail-closed: a specifier this build cannot
  // resolve fails here, and a resolved id the emitted module graph does not
  // carry fails the manifest join; neither path falls back to guessing a
  // different same-named module.
  const islandModuleIds = new Map<string, string>();
  const declaredIslandSpecifiers = [...new Set(islandEntries.map((entry) => entry.modulePath))];

  // #1544: the shared element-runtime chunk's grouping identity — the
  // element package root, resolved from the same virtual entry as island
  // modules. Resolve before chunk grouping so actual runtime dependencies
  // can be identified whether an island imports them directly or indirectly.
  const elementRuntimeIdentity: ElementRuntimeIdentity | null = null;
  const documentServicesId: string | undefined = undefined;
  // #1836: the graph-native module ids the bundler reports in `moduleParsed`.
  // The resolver-answered document-services id is not necessarily the form the
  // parsed graph is keyed by (win32 native separators vs the bundler's POSIX
  // ids), so the closure must be walked from the bundler's own id. Captured by
  // the identity plugin below, consumed by the same plugin's `buildEnd`.
  const parsedModuleIds: string[] = [];

  const clientAssetIslands: ClientAssetIslandInput[] = [
    ...selectedLocalTags.map((tagName, index) => ({
      entry: islandEntries[index],
      sourceFile: resolve(
        root,
        selectedLocalFiles[index]
          ? `${islandsDir}/${selectedLocalFiles[index]}`
          : `${islandsDir}/${tagName}.ts`,
      ),
    })),
    // Package-side islands keep their declared specifier as the identity the
    // manifest join resolves: the identity pass above pins each specifier to
    // the actual module id, and the join confirms that id against the emitted
    // graph before any island is attributed.
    ...islandEntries.slice(selectedLocalTags.length).map((entry) => ({
      entry,
      sourceFile: null,
    })),
  ];

  // The chunk-grouping identities for the declared package islands — the
  // actual module ids the identity pass resolved, the same ids the asset
  // manifest joins on. Every admitted package island was resolved or the
  // build already failed, so a missing id here is an internal ordering bug
  // and fails instead of grouping on the raw specifier.
  const packageDeclIdentities = () =>
    selectedPackageDecls.map((island) => packageIslandIdentity(island, islandModuleIds));

  const packageSpecifiers = new Set(selectedPackageDecls.map((island) => island.modulePath));
  // The workspace anchor for the generated entry's machine-independent error
  // copy, derived from this build's ROOT — never from a module-load-time cwd.
  const recipeModuleWorkspaceRoot = findBuildWorkspaceRootOrUndefined(root);
  const activationModules = createIslandActivationModules(islandEntries);
  const activationReferences = new Map<string, string>();
  const activationFiles = new Map<string, { file: string; css: string[] }>();
  const directActivationSources = new Set<string>();

  const buildClientEntryCode = (): string =>
    generateClientEntry(islandEntries, {
      enhancedForms,
      specializeScheduler: true,
      responseCatalogue: true,
      ...(recipeModuleWorkspaceRoot === undefined
        ? {}
        : { workspaceRoot: recipeModuleWorkspaceRoot }),
      ...(styleIntegration?.provider.documentDelivery === 'graph-entry'
        ? { styleEntry: styleIntegration.provider.documentSheetModule }
        : {}),
    });

  // ADR-0185 D-1/D-2/D-5 (PR2 B4): this build's authoritative cross-module
  // recipe graph. The scan itself is resolver-driven and runs in the plugin's
  // `buildStart` (which Vite executes before the first transform), so the holder
  // is created here and read through closures by the compiler plugin: an island
  // that references an imported component compiles that child module as a recipe
  // module and resolves the parent's tag through the same graph — no guessed
  // predicate, no second resolution source.
  const recipeModuleGraph = createRecipeModuleGraphHost();
  // A18-04 I2: the class-candidate view this build's transform and discovery
  // pass share. It answers PRECOMPILED package modules with the class tokens
  // their componentManifest declares (attributed to the composing roots' sheet
  // scopes) instead of the shipped-artifact "none" fact, because the package's
  // shipped bytes carry no recoverable tokens and the writers below would
  // otherwise overwrite the declared truth with an empty list. The scan that
  // proves those modules runs in the recipe-graph plugin's `buildStart`, always
  // before the first write.
  const candidateRegistry = guardPackageComponentClassCandidates(
    shadowCandidateRegistry,
    () => recipeModuleGraph.current,
    (file) => stableModuleId(file, root, recipeModuleWorkspaceRoot),
  );
  // The generated-element site resolver is built ONCE: the generated lane's site
  // fact and the recipe scan's root-kind fact must come from the same closure.
  const generatedElementSite = createGeneratedElementSiteResolver(
    islandsDir,
    collectPackageIslandModuleSites(ctx.phase1.packageIslandDecls, {
      root,
      workspaceRoot: recipeModuleWorkspaceRoot,
    }),
    // The sidecar-declared tags the Phase 1 scan read (alpha16 tag-source
    // slice): the second source, after package manifests and before the
    // islands-directory convention.
    ctx.phase1.declaredElementTags,
    // An .mdx route's tag derives from its route-relative path; the resolver is
    // the only place that can answer its virtual module id. The route-relative
    // derivation anchors at this client build's ROOT, never the process cwd.
    ctx.phase3.routesDir || 'app/routes',
    root,
  );
  // The islands' scan seeds + (A18-04 I3) their package-sheet delivery
  // identities: one derivation, so scan and delivery cannot disagree.
  const recipePlan = recipeIslandPlan({
    root,
    islandsDir,
    workspaceRoot: recipeModuleWorkspaceRoot,
    islands: recipeIslandPlanEntries(selectedLocalTags, selectedLocalFiles),
    meta: ctx.phase1.islandMeta,
    site: generatedElementSite,
  });

  // Restore RegExp from serialized noExternal patterns
  const noExternalPatterns = (ctx.phase3.ssrNoExternal || []).map((item) => {
    if (typeof item === 'string') return item;
    if (item && typeof item === 'object' && (item as Record<string, unknown>).__type === 'RegExp') {
      return new RegExp(
        (item as { source: string; flags: string }).source,
        (item as { source: string; flags: string }).flags,
      );
    }
    return item;
  });

  const clientOutDir = resolve(root, outDir, 'client');
  const clientBase = ctx.phase3.base || '/';

  // The selected engine's plugins, in the two positions their ordering
  // requires (alpha15 S lane + stage 2B). A `graph-entry` provider contributes
  // its virtual entry plus the official peer (`@tailwindcss/vite`, an optional
  // peer that fails closed with the loader's own coded diagnostic when
  // missing) BEFORE the discovery pass — Vite's CSS graph compiles that entry
  // as it reaches it — and its sheet-compiling half after. A `generated`
  // provider contributes only the sheet half. Absent — not inert — when no plan
  // exists, so an unselected engine is never imported.
  const styleGraphPlugins = styleIntegration?.graphPlugins ?? [];
  const styleSheetPlugins = styleIntegration?.sheetPlugins ?? [];

  // this build owns the island style asset protocol's `.css`
  // artifacts. The emission records feed the manifest's `styles` field and
  // the Phase 3 SSR read.
  const styleAssetRecords = new Map<string, StyleAssetRecord>();
  // One emission state for this build: the graph path and the server-rendered
  // discovery pass share it (S-C1.4 packed fix).
  const styleAssetEmission = clientStyleAssetPlugin(styleAssetRecords);

  return {
    kind: 'build',
    state: {
      ctx,
      root,
      outDir,
      islandsDir,
      localIslands,
      localIslandFiles,
      packageIslandDecls,
      compilerBehaviorDecls,
      serializedAlias,
      enhancedForms,
      stylePlan,
      shadowCandidateRegistry,
      walkedSources,
      componentSheetCandidates,
      documentCandidates,
      styleIntegration,
      isSourceExtractingProvider,
      reachableScan,
      scanSources: options.sources,
      seeds,
      hasServerRenderedRoots,
      selectedLocalTags,
      selectedLocalFiles,
      selectedPackageDecls,
      selectedCompilerBehaviorDecls,
      islandEntries,
      entryHasClientJs,
      hasClientIslands,
      styleOnlyEmission,
      islandModuleIds,
      declaredIslandSpecifiers,
      runtimeState: { identity: elementRuntimeIdentity, documentServicesId },
      parsedModuleIds,
      clientAssetIslands,
      packageDeclIdentities,
      packageSpecifiers,
      activationModules,
      activationReferences,
      activationFiles,
      directActivationSources,
      buildClientEntryCode,
      recipeModuleGraph,
      recipeModuleWorkspaceRoot,
      candidateRegistry,
      generatedElementSite,
      recipePlan,
      noExternalPatterns,
      clientOutDir,
      clientBase,
      styleGraphPlugins,
      styleSheetPlugins,
      styleAssetRecords,
      styleAssetEmission,
    },
  };
}

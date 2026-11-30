// Single-file cohesion is a deliberate trade against small-parts granularity (comply-or-explain, design-principles.md:16-19): the client island build and the client asset manifest it emits are one fact — compile-time island identity joined with the build manifest and Rollup module metadata can only be authored where the build runs; the boundary is a library module exporting buildClient() for closeBundle() in the open:build plugin, producing dist/client/islands/*.js plus the manifest consumed by SSG post-processing, with a required ctx and no globalThis fallback.
/**
 * @openelement/router - CLI: Client Island Build
 *
 * Client build for Island components.
 * Produces dist/client/islands/*.js + manifest for SSG post-processing, and
 * the client asset manifest (#1471) — compile-time island identity joined
 * with the build manifest and Rollup module metadata.
 *
 * Library module: exports buildClient(), invoked from closeBundle() in the
 * open:build plugin (the `oe build` task of a generated project runs the
 * unified multi-phase build). ctx parameter is required (no globalThis
 * fallback).
 */

import { existsSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import process from 'node:process';
import { build as viteBuild, type InlineConfig } from 'vite';
import { dirname, isAbsolute, join, relative, resolve } from 'pathe';
import {
  clientEntryHasClientJs,
  extractCustomElementTags,
  generateClientEntry,
} from '../vite/internal/ssg/index.ts';
import { runtimeModulePath } from '../vite/internal/runtime-module-path.ts';
import { findBuildWorkspaceRootOrUndefined } from '../vite/workspace-alias.ts';
import {
  collectPackageIslandModuleSites,
  createGeneratedElementSiteResolver,
} from '../vite/generated-element-site.ts';
import { buildClientIslandEntries } from '../vite/internal/ssg/client-island-entries.ts';
import { ISLAND_ACTIVATION_PREFIX } from '../vite/internal/ssg/document-island-catalogue.ts';
import { closedIslandSource } from '../vite/internal/ssg/document-island-source.ts';
import {
  createIslandActivationModules,
  DOCUMENT_ISLANDS_RUNTIME_SPECIFIER,
  ELEMENT_DOCUMENT_SERVICES_RUNTIME_SPECIFIER,
  REGISTER_ISLAND_RUNTIME_SPECIFIER,
  registerIslandRuntime,
  resolveElementDocumentServicesModule,
} from '../vite/internal/ssg/entry-client-codegen.ts';
import {
  type ClientIslandDeliveryEntry,
  type IslandDeliveryMeta,
  resolveIslandDeliveryTags,
} from '../vite/internal/ssg/delivery.ts';
import { walkHtmlFileEntries } from '../vite/internal/html-files.ts';
import { VIRTUAL_RUNTIME_SPECIFIERS } from '../vite/internal/ssg/entry-generators.ts';
import type { OpenElementBuildContext } from '../vite/build-context.ts';
import type { IslandDecl } from '@openelement/protocol/ssg';
import type { ClientAssetManifest } from '@openelement/protocol/client-assets';
import {
  type ClientAssetIslandInput,
  createClientAssetManifest,
  collectClientBuildChunks,
  findClientEntryStyles,
  packageIslandChunkName,
  readViteClientManifest,
} from '../vite/client-asset-manifest.ts';
import { createClassCandidateRegistry, stableModuleId } from '@openelement/compiler';
import { guardPackageComponentClassCandidates } from '../vite/internal/package-class-candidates.ts';
import { stylePlanForApp } from '../vite/internal/style-plan.ts';
import { createStyleBuildIntegration } from '../vite/internal/style-provider.ts';
import {
  ELEMENT_RUNTIME_ENTRY_SPECIFIER,
  type ElementRuntimeIdentity,
  documentServiceModuleIds,
  isDocumentServiceModule,
  elementRuntimeChunkName,
  collectElementRuntimeChunks,
  elementRuntimePreloads,
  elementRuntimeSingleCopyPlugin,
  requireEntryStaticGraphFreeOfRuntime,
  resolveElementRuntimeIdentity,
} from '../vite/internal/element-runtime-chunk.ts';
import {
  requireViteHelperChunk,
  VITE_HELPER_CHUNK_NAME,
  viteHelperChunkName,
} from '../vite/internal/vite-helper-chunk.ts';
import { realpathSync } from 'node:fs';
import { realPathKey } from '../vite/internal/real-path-key.ts';
import { islandStyleDeclarations } from '../vite/internal/island-style-declarations.ts';
import {
  setClientIslandStyleAssets,
  setClientIslandUtilityTags,
} from '../vite/internal/island-style-build-assets.ts';
import {
  buildPageClassificationContext,
  resolvePageComponentIsland,
} from '../vite/internal/ssg/page-classification.ts';
import { browserEntryBoundaryPlugin } from '../vite/internal/browser-entry-boundary.ts';
import { browserEntryGraphPlugin } from '../vite/internal/browser-entry-graph.ts';
import { resolvePackageIslandProvider } from '../vite/internal/package-island-provider.ts';
import {
  createRecipeModuleGraphHost,
  recipeModuleGraphPlugin,
} from '../vite/internal/recipe-module-graph.ts';
import { recipeIslandPlan, recipeIslandPlanEntries } from '../vite/internal/recipe-island-plan.ts';
import {
  analyzeModuleSemantics,
  clearStyleRequests,
  compiledElementPlugin,
  styleRequestModuleId,
} from '@openelement/compiler';
import { ELEMENT_RUNTIME_MESSAGES_DEFINE } from '../vite/internal/element-error-messages.ts';
import { ELEMENT_RUNTIME_PROBE_DEFINE } from '../vite/internal/element-runtime-probe.ts';
import {
  type ServerRenderedSeeds,
  type StyleAssetRecord,
  clientStyleAssetPlugin,
  serverRenderedStyleEdgesPlugin,
} from '../vite/internal/style-assets.ts';
import { ROUTER_MODULE_VOCABULARY } from '@openelement/protocol/module-vocabulary';
import {
  resolveViteServerComponentSource,
  serverComponentAdmissionTags,
} from '../vite/internal/server-component-host.ts';
import { compilerBehaviorDeclarations } from '../vite/internal/ssg/client-admission.ts';
import { sortAliasEntries } from '../vite/alias-utils.ts';
import { formatError } from '@openelement/element';
import { createLogger } from '@openelement/element';
import { buildError, ClientAssetErrorCode, ClientBuildErrorCode } from '../internal/error-codes.ts';
import {
  CHUNK_SIZE_WARNING_LIMIT_KB,
  DEFAULT_ISLANDS_DIR,
  DEFAULT_OUT_DIR,
} from '../vite/internal/paths.ts';

const log = createLogger('build-client');

const VIRTUAL_CLIENT_ENTRY_ID = 'virtual:open-client-entry';
const RESOLVED_CLIENT_ENTRY_ID = '\0' + VIRTUAL_CLIENT_ENTRY_ID;

type DeliveryIslandRecord = IslandDeliveryMeta & { tagName?: string };

function deliveryTagsForLocal(
  tagName: string,
  meta: Partial<DeliveryIslandRecord> | undefined,
): string[] {
  return resolveIslandDeliveryTags(tagName, meta?.tags, meta?.tagNames, tagName);
}

function deliveryTagsForPackage(island: IslandDecl): string[] {
  const delivery = island as IslandDecl & DeliveryIslandRecord;
  return resolveIslandDeliveryTags(
    island.tagName,
    delivery.tags,
    delivery.tagNames,
    island.tagName,
  );
}

/**
 * The chunk-grouping identity for one declared package island: the module id
 * the client build's identity pass resolved for the island's declared
 * specifier — the same id the asset manifest joins on. Every admitted
 * specifier is resolved before chunk grouping runs, so a missing id here is
 * an internal ordering bug and fails with a coded build error instead of
 * grouping chunks on the raw specifier.
 */
export function packageIslandIdentity(
  island: IslandDecl,
  islandModuleIds: ReadonlyMap<string, string>,
): { tagName: string; identity: string } {
  const identity = islandModuleIds.get(island.modulePath);
  if (!identity) {
    throw buildError(
      ClientBuildErrorCode.PACKAGE_IDENTITY_UNRESOLVED,
      `[openElement] Package island "${island.tagName}" declared specifier ` +
        `"${island.modulePath}" was never resolved by the client build's identity pass — ` +
        `refusing to group chunks on an unresolved identity`,
    );
  }
  return { tagName: island.tagName, identity };
}

const SOURCE_EXTENSIONS = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];

function sourceCandidates(base: string): string[] {
  const withoutExtension = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(base)
    ? base.replace(/\.(?:ts|tsx|js|jsx|mjs|cjs)$/, '')
    : base;
  const stems = withoutExtension === base ? [base] : [base, withoutExtension];
  return [
    ...new Set(
      stems.flatMap((stem) => [
        stem,
        ...SOURCE_EXTENSIONS.slice(1).map((extension) => `${stem}${extension}`),
        ...SOURCE_EXTENSIONS.slice(1).map((extension) => join(stem, `index${extension}`)),
      ]),
    ),
  ];
}

function isWithinRoot(candidate: string, root: string): boolean {
  const fromRoot = relative(resolve(root), resolve(candidate));
  return fromRoot === '' || (!fromRoot.startsWith('..') && !isAbsolute(fromRoot));
}

function existingSourceFile(candidates: readonly string[]): string | null {
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      readFileSync(candidate, 'utf8');
      return candidate;
    } catch {
      // A directory or unreadable path is not a source graph node.
    }
  }
  return null;
}

function resolveSourceImport(fromFile: string, specifier: string, root: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const cleanSpecifier = specifier.split(/[?#]/, 1)[0];
  const base = resolve(dirname(fromFile), cleanSpecifier);
  if (!isWithinRoot(base, root)) return null;
  if (base.replaceAll('\\', '/').includes('/node_modules/')) return null;
  return existingSourceFile(sourceCandidates(base));
}

function resolveConfiguredSource(root: string, importPath: string): string | null {
  const candidate = importPath.startsWith('/')
    ? resolve(root, importPath.slice(1))
    : resolve(root, importPath);
  if (!isWithinRoot(candidate, root)) return null;
  return existingSourceFile(sourceCandidates(candidate));
}

/**
 * Select only admitted island tags that are observable in the rendered site
 * or in a request-time page source. This keeps a declaration from becoming a
 * client-bundle tax merely because it exists in app/islands/.
 */
/**
 * The server-renderable module roots the CSS discovery pass walks (S-C1.4).
 *
 * Route/page/layout sources are SERVER-renderable roots and have nothing to do
 * with browser hydration: this list must never be NARROWED to the island set
 * the client bundle admits (a component whose JavaScript is never admitted to a
 * client bundle still owns stylesheets that must be emitted). Three
 * authoritative, hydration-independent sources are unioned with the traversal's
 * own file set:
 *
 *  - the production build plan's route modules (`ctx.buildPlan.routes`), which
 *    exist whenever the build knows a route — including builds where the
 *    optional route cache the traversal reads is empty;
 *  - the configured layout shells (`layout` / `layouts`), which render on the
 *    server for every route but are not route modules themselves;
 *  - every SSR-RENDERABLE island module, which is exactly the set the generated
 *    SSR entry imports: the entry registers each admitted tag so any of them
 *    can appear in server-rendered markup, whether or not a page references it.
 *    A package island no page references (the packed consumer's installed
 *    `@openelement/ui/open-input`) is such a root — its `.css` edge is loaded by
 *    the SSR build like any other, and the client build owns that emitted asset.
 *
 * Island modules are returned as SPECIFIERS: a package island is addressable
 * only through the bundler's own resolution, and the discovery pass resolves
 * them exactly as the entry's import does.
 */
function serverRenderedSeeds(
  ctx: OpenElementBuildContext,
  root: string,
  scanned: ReadonlySet<string>,
  declared: {
    readonly localTagNames: readonly string[];
    readonly localFiles: readonly string[];
    readonly packageDecls: readonly IslandDecl[];
  },
): ServerRenderedSeeds {
  const seeds = new Set(scanned);
  for (const route of ctx.buildPlan?.routes ?? []) {
    const file = resolve(root, route.filePath);
    if (existsSync(file)) seeds.add(file);
  }
  const shells = [ctx.phase3.layout, ...Object.values(ctx.phase3.layouts ?? {})];
  for (const shell of shells) {
    const source = (shell as { import?: unknown } | null | undefined)?.import;
    if (typeof source !== 'string') continue;
    const file = resolve(root, source.startsWith('/') ? source.slice(1) : source);
    if (existsSync(file)) seeds.add(file);
  }
  // The SSR entry's island imports, read from the same two facts the entry
  // generator reads: the DECLARED islands (the client bundle's reachability
  // selection runs later and must not narrow this) and the admission plan's
  // renderable set. A `hydrate: 'only'` island renders no server markup and is
  // excluded by that set, so its sheets never become a build tax.
  const renderableTags =
    ctx.phase1.ssrAdmissionPlan === null
      ? undefined
      : new Set(ctx.phase1.ssrAdmissionPlan.renderableTags);
  const isRenderable = (tags: readonly string[]): boolean =>
    renderableTags === undefined || tags.some((tag) => renderableTags.has(tag));
  const islandsDir = ctx.phase3.islandsDir || DEFAULT_ISLANDS_DIR;
  declared.localTagNames.forEach((tagName, index) => {
    const meta = ctx.phase1.islandMeta[tagName] as Partial<DeliveryIslandRecord> | undefined;
    if (!isRenderable(deliveryTagsForLocal(tagName, meta))) return;
    const islandFile = declared.localFiles[index];
    if (!islandFile) return;
    const file = resolve(root, islandsDir, islandFile);
    if (existsSync(file)) seeds.add(file);
  });
  const specifiers = new Set<string>();
  for (const island of declared.packageDecls) {
    if (!isRenderable(deliveryTagsForPackage(island))) continue;
    specifiers.add(island.modulePath);
  }
  return { files: [...seeds], specifiers: [...specifiers] };
}

export interface ReachableSourceScan {
  /** The admitted island tags observable in the rendered site or page sources. */
  readonly tags: Set<string>;
  /**
   * Every local source file the traversal visited — the route/page/layout
   * modules the server renders and everything they import. It is the SEED set
   * of the server-rendered style-edge pass (S-C1.4, #1609), which then walks
   * the static module graph through the bundler's own resolver.
   */
  readonly sourceFiles: Set<string>;
}

export function findReachableIslandTags(
  ctx: OpenElementBuildContext,
  root: string,
  outDir: string,
  candidates: string[],
): ReachableSourceScan {
  const plan = ctx.phase1.ssrAdmissionPlan;
  const admitted = plan
    ? new Set([...plan.renderableTags, ...plan.clientOnlyTags])
    : new Set(candidates);
  const allowed = candidates.filter((tag) => admitted.has(tag));
  const reachable = new Set<string>();
  const candidateSet = new Set(allowed);
  const recordTags = (tags: Iterable<string>): void => {
    for (const tag of tags) {
      if (candidateSet.has(tag)) reachable.add(tag);
    }
  };

  // Generated islands need not contain a registration call or an authored
  // tag string. Join the import walk to the scanner's admitted file identity.
  const islandsDir = ctx.phase3.islandsDir || DEFAULT_ISLANDS_DIR;
  const deliveryByFile = new Map<string, string[]>();
  ctx.phase1.islandTagNames.forEach((tag, index) => {
    const islandFile = ctx.phase1.islandFiles[index];
    if (islandFile === undefined) return;
    const key = realPathKey(resolve(root, islandsDir, islandFile));
    deliveryByFile.set(key, [
      ...(deliveryByFile.get(key) ?? []),
      ...deliveryTagsForLocal(tag, ctx.phase1.islandMeta[tag]),
    ]);
  });

  const visitedSourceFiles = new Set<string>();
  const recordSourceFile = (filePath: string): void => {
    const normalizedPath = resolve(filePath);
    if (visitedSourceFiles.has(normalizedPath)) return;
    visitedSourceFiles.add(normalizedPath);
    let source: string;
    try {
      source = readFileSync(normalizedPath, 'utf8');
    } catch {
      return;
    }
    const semantics = analyzeModuleSemantics(source, normalizedPath, {
      vocabulary: ROUTER_MODULE_VOCABULARY,
    });
    recordTags(semantics.referencedCustomElementTags);
    // Importing a local island module is an explicit registration-capability
    // edge even when its tag is created later by opaque third-party code.
    // The declaration itself is therefore observable reachability evidence.
    recordTags(semantics.definedCustomElementTags);
    recordTags(deliveryByFile.get(realPathKey(normalizedPath)) ?? []);
    for (const specifier of semantics.relativeImports) {
      const imported = resolveSourceImport(normalizedPath, specifier, root);
      if (imported) recordSourceFile(imported);
    }
  };

  for (const entry of walkHtmlFileEntries(resolve(root, outDir))) {
    recordTags(extractCustomElementTags(readFileSync(entry.absolutePath, 'utf8')));
  }

  const routesDir = ctx.phase3.routesDir || 'app/routes';
  // A generated page route imports its island component as a VALUE
  // (`definePage(ImportedCard)`): the route source carries no tag string and the
  // island module registers no element, so the source walk above cannot see the
  // tag. The page-classification context (ONE builder, shared with the entry
  // descriptor) resolves that import edge to the local island, and the tag joins
  // the reachable set only when it is already admitted (`candidateSet`).
  const pageClassificationContext = buildPageClassificationContext({
    routesDir,
    islandsDir: ctx.phase3.islandsDir || DEFAULT_ISLANDS_DIR,
    islandTagNames: ctx.phase1.islandTagNames ?? [],
    islandFiles: ctx.phase1.islandFiles ?? [],
    islandMeta: ctx.phase1.islandMeta ?? {},
    // Same declared-component map the entry descriptor uses (P-4 fix): the client
    // reachability seed must agree with the classifier about which module a page
    // resolves to, or a generated page's island never joins the client entry.
    ...(ctx.phase1.declaredElementTags === undefined
      ? {}
      : { declaredTags: ctx.phase1.declaredElementTags }),
    ...(ctx.phase1.declaredElementHostExports === undefined
      ? {}
      : { declaredHostExports: ctx.phase1.declaredElementHostExports }),
    resolveHostIdentity: (moduleId, tagName) => {
      const producer = ctx.phase1.declaredElementHostExports?.get(moduleId);
      return producer === undefined
        ? { kind: 'light-no-producer', component: tagName }
        : { kind: 'producer', component: tagName, ssrHostExport: producer };
    },
  });
  for (const route of ctx.phase1.cachedRoutes ?? []) {
    if (route.type !== 'page' || route.special) continue;
    recordSourceFile(resolve(root, routesDir, route.filePath));
    const pageIsland = resolvePageComponentIsland(route, pageClassificationContext);
    if (pageIsland !== undefined && candidateSet.has(pageIsland.tagName)) {
      reachable.add(pageIsland.tagName);
    }
  }

  const layoutConfigs = [ctx.phase3.layout, ...Object.values(ctx.phase3.layouts ?? {})];
  for (const shell of layoutConfigs) {
    if (!shell || typeof shell !== 'object') continue;
    const shellFile = resolveConfiguredSource(root, shell.import);
    if (shellFile) recordSourceFile(shellFile);
  }

  // A project without route metadata can still call buildClient() directly
  // (used by adapter integrations). In that case preserve admitted entries;
  // normal app builds always have HTML or route sources to establish reachability.
  if ((ctx.phase1.cachedRoutes ?? []).length === 0 && reachable.size === 0) {
    return { tags: new Set(allowed), sourceFiles: visitedSourceFiles };
  }
  return { tags: reachable, sourceFiles: visitedSourceFiles };
}

async function removeClientDeliveryArtifacts(root: string, outDir: string): Promise<void> {
  await rm(resolve(root, outDir, 'client'), { recursive: true, force: true }).catch(() => {});
  await rm(resolve(root, outDir, 'island-manifests'), { recursive: true, force: true }).catch(
    () => {},
  );
}

// #868: the browser runtimes are real modules bundled through virtual
// specifiers — resolved by the shared runtimeModulePath helper
// (vite/internal/runtime-module-path.ts).

type ViteBuildOptionsWithManifest = NonNullable<InlineConfig['build']> & {
  manifest?: boolean;
};

type ViteInlineConfigWithManifest = Omit<InlineConfig, 'build'> & {
  build?: ViteBuildOptionsWithManifest;
};

async function buildClient(ctx: OpenElementBuildContext): Promise<{
  manifest: ClientAssetManifest | null;
  files: string[];
  runtimePreloads?: ReadonlyMap<string, readonly string[]>;
}> {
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
  const reachableScan = findReachableIslandTags(ctx, root, outDir, candidateTags);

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
    return { manifest: null, files: [] };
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
    return { manifest: null, files: [] };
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
  let elementRuntimeIdentity: ElementRuntimeIdentity | null = null;
  let documentServicesId: string | undefined;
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
  const activationModules = createIslandActivationModules(islandEntries);
  const activationReferences = new Map<string, string>();
  const activationFiles = new Map<string, { file: string; css: string[] }>();
  const directActivationSources = new Set<string>();

  const buildClientEntryCode = (): string =>
    generateClientEntry(islandEntries, {
      enhancedForms,
      specializeScheduler: true,
      responseCatalogue: true,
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
  const recipeModuleWorkspaceRoot = findBuildWorkspaceRootOrUndefined(root);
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
    // the only place that can answer its virtual module id.
    ctx.phase3.routesDir || 'app/routes',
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
    define: { ...ELEMENT_RUNTIME_MESSAGES_DEFINE, ...ELEMENT_RUNTIME_PROBE_DEFINE },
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
      emptyOutDir: true,
      chunkSizeWarningLimit: CHUNK_SIZE_WARNING_LIMIT_KB,
      minify: 'oxc',
      manifest: true,
      modulePreload: {
        // Response hints already select eager runtime imports. The activation
        // file fetches its own JS through the native module graph; Vite keeps
        // the stylesheet dependencies independently of this JS-only filter.
        resolveDependencies: (_file, deps, { hostId }) =>
          hostId.startsWith('islands/activate-') ? [] : deps,
      },
      rollupOptions: {
        // Workers have separate Rolldown options and no native HTMLElement.
        transform: { define: { OE_DOCUMENT_CLIENT_BUILD: 'true' } },
        input: { client: VIRTUAL_CLIENT_ENTRY_ID },
        output: {
          format: 'esm',
          entryFileNames: (chunk) =>
            chunk.facadeModuleId?.startsWith('\0' + ISLAND_ACTIVATION_PREFIX)
              ? 'islands/[name]-[hash].js'
              : 'islands/[name].js',
          chunkFileNames: 'islands/[name]-[hash].js',
          // B2 gap (a) is why the output uses `codeSplitting`, not
          // `manualChunks`.
          //
          // Every rule below used to be a `manualChunks` function — the
          // Rollup-compat shim — and that worked for as long as every
          // module it had an opinion about was an ordinary resolved
          // module. Vite's injected preload helper is not: it is created
          // by Vite's NATIVE import-analysis plugin
          // (`native:import-analysis-build`), and the compat shim does
          // not re-home it. Measured, not inferred: `manualChunks` is
          // called with `\0vite/preload-helper.js` and returns the helper
          // chunk name, and the helper still lands in the island chunk —
          // reproduced on the real www build and on a minimal
          // one-entry/two-island repro. `codeSplitting` and
          // `manualChunks` are mutually exclusive (specifying both
          // silently discards `manualChunks`), so this is a migration of
          // the one decision into the surface that can express all of
          // it, never an addition beside the old one.
          //
          // Keep the eager helper group above the package-wide rules. It
          // claims the resolved document-services closure too, including
          // the dependencies those services share with the island runtime.
          codeSplitting: {
            groups: [
              {
                name(id: string) {
                  if (id === '\0' + REGISTER_ISLAND_RUNTIME_SPECIFIER)
                    return VITE_HELPER_CHUNK_NAME;
                  const helperChunk = viteHelperChunkName(id);
                  if (helperChunk) return helperChunk;
                  if (isDocumentServiceModule(id, elementRuntimeIdentity)) {
                    return hasClientIslands ? VITE_HELPER_CHUNK_NAME : 'element-document-services';
                  }
                  return null;
                },
                priority: 100,
                includeDependenciesRecursively: false,
              },
              {
                // Group by static reachability from each island entry. Merging
                // unrelated subgroups would make a small island download
                // context and list support used only by a different island.
                name: (id) => elementRuntimeChunkName(id, elementRuntimeIdentity) ?? null,
                entriesAware: true,
                priority: 50,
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
        islandSeeds: recipePlan.seeds,
        onScan: recipePlan.join,
      }),
      // S-C1.4 (#1609) + defect B: the sources the SERVER renders are part of the
      // same asset build. The pass walks their static module graph through this
      // build's resolver, asks the compiler for each module's admission facts —
      // the authored `.css` edges AND the statically admitted class candidates
      // (defect B) — and registers both. It is mounted FIRST of the two
      // consumers: its `buildStart` discovery must complete before the
      // component stylesheet below compiles from those candidates. Emission of
      // the walked edges happens in the pass's own `load` hook, through the
      // SAME emission plugin further down — so a server-only sheet is emitted,
      // hashed and named exactly like an island's, and no server-only
      // JavaScript enters any client bundle.
      serverRenderedStyleEdgesPlugin(
        seeds,
        styleAssetEmission,
        candidateRegistry,
        // Admission is the scanned manifests (explicit and scan-derived alike):
        // the discovery pass uses the list to tell the app when a component
        // package it merely IMPORTS is not delivered. See the plugin's
        // parameter note.
        (ctx.phase1.packageManifests ?? []).map((manifest) => manifest.packageName),
        // The walk's own reads, republished for a provider whose extractors
        // consume source (alpha15 stage 2B). Absent — not empty — when the
        // selected engine's integration owns its own detection, so a Tailwind
        // build pays nothing for a map it will never read.
        isSourceExtractingProvider ? walkedSources : undefined,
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
        // B5/F5: the server-rendered style discovery compiles the same generated
        // islands this build transforms. Give it the SAME authoritative recipe
        // facts (the scan plugin above ran its `buildStart` first), so a composing
        // island's class tokens reach the component sheet instead of being
        // skipped by the single-module entry.
        () => recipeModuleGraph.current?.resolve ?? null,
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
      compiledElementPlugin({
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
        generatedRecipeModule: (moduleId) =>
          recipeModuleGraph.current?.modules.get(moduleId) ?? null,
        generatedComponentModule: (specifier, importer) =>
          recipeModuleGraph.current?.resolve(specifier, importer) ?? null,
      }),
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
          if (activationModules.has(id) || id === REGISTER_ISLAND_RUNTIME_SPECIFIER)
            return '\0' + id;
          if (id === DOCUMENT_ISLANDS_RUNTIME_SPECIFIER)
            return runtimeModulePath('./ssg/document-islands.ts');
          // #868: the client runtimes resolve to their real source modules,
          // so they typecheck, bundle and minify like any other module.
          if (id === VIRTUAL_RUNTIME_SPECIFIERS.scheduler) {
            return runtimeModulePath('./ssg/island-scheduler.ts');
          }
          if (id === VIRTUAL_RUNTIME_SPECIFIERS.enhance) {
            return runtimeModulePath('./ssg/form-enhancement-loader.ts');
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
              elementRuntimeIdentity = resolveElementRuntimeIdentity(runtimeResolved.id);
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
              documentServicesId = services.id;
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
          if (elementRuntimeIdentity === null || documentServicesId === undefined) return;
          elementRuntimeIdentity = {
            ...elementRuntimeIdentity,
            documentServices: documentServiceModuleIds(
              documentServicesId,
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
        getElementPackageRoot: () => elementRuntimeIdentity?.packageRoot ?? null,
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
    ],
  };

  try {
    const outputs = await viteBuild(clientConfig);
    const publicFiles = (Array.isArray(outputs) ? outputs : [outputs]).flatMap((result) =>
      'output' in result
        ? result.output.map((entry) => entry.fileName).filter((name) => !name.startsWith('.vite/'))
        : [],
    );
    log.info('Client bundle built -> ' + clientOutDir);

    const emittedChunks = collectClientBuildChunks(outputs);
    const shipsGeneratedIsland = islandEntries.some(
      (entry) => entry.generatedLane === true && entry.strategy !== 'none',
    );
    const runtimeFiles = collectElementRuntimeChunks(
      emittedChunks,
      elementRuntimeIdentity,
      shipsGeneratedIsland,
    );
    const runtimePreloads = elementRuntimePreloads(emittedChunks, runtimeFiles, clientBase);
    requireViteHelperChunk(emittedChunks);
    if (entryHasClientJs) {
      requireEntryStaticGraphFreeOfRuntime(
        emittedChunks,
        elementRuntimeIdentity,
        RESOLVED_CLIENT_ENTRY_ID,
      );
    }

    // #1471: the client asset manifest — compile-time island identity joined
    // with the build manifest and Rollup module metadata (never output file
    // names). Stored on ctx so closeBundle's post-processing and the
    // request-time artifact consume the same record. The island identities
    // travel with it: the map this build's identity pass resolved — declared
    // specifier to actual module id — is what the manifest joins on, and a
    // resolved id the emitted module graph does not carry fails the build.
    // Fails closed: a missing/corrupted manifest, a missing client entry, or
    // an island that cannot be attributed to exactly one emitted module fails
    // Phase 2.
    ctx.clientAssetManifest = await createClientAssetManifest({
      root,
      base: clientBase,
      islands: clientAssetIslands,
      manifestPath: join(clientOutDir, '.vite', 'manifest.json'),
      buildResult: outputs,
      resolvedIslandModuleIds: islandModuleIds,
      styleFileNames: [...styleAssetRecords.values()].map((record) => record.fileName),
    });

    const generatedSpecifiers = new Set(
      islandEntries
        .filter((entry) => entry.generatedLane && !entry.isPackage)
        .map((entry) => entry.modulePath),
    );
    // An application alias can redirect even a framework-looking import.
    const hasSourceAlias = serializedAlias.some(({ find }) =>
      ['@openelement/element', '@openelement/router'].some((source) =>
        typeof find === 'string'
          ? source === find || source.startsWith(find + '/')
          : new RegExp(find).test(source),
      ),
    );
    const potentialHosts = (specifier: string): readonly string[] | undefined => {
      if (hasSourceAlias || !generatedSpecifiers.has(specifier)) return undefined;
      const moduleId = islandModuleIds.get(specifier);
      if (!moduleId || !existsSync(moduleId)) return undefined;
      const source = readFileSync(moduleId, 'utf8');
      const tags = closedIslandSource(source, moduleId);
      if (!tags || tags.some((tag) => !Object.hasOwn(ctx.clientAssetManifest!.islands, tag))) {
        return undefined;
      }
      return tags;
    };

    const activationUrls = new Set<string>();
    for (const [id, activation] of activationModules) {
      const emitted = activationFiles.get(id);
      if (
        emitted === undefined ||
        !emittedChunks.some(
          (chunk) => chunk.fileName === emitted.file && chunk.facadeModuleId === '\0' + id,
        )
      ) {
        throw buildError(
          ClientAssetErrorCode.ISLAND_UNMAPPED,
          `No emitted activation module for ${activation.tags.join(', ')}`,
        );
      }
      const children = potentialHosts(activation.modulePath);
      const file = `${clientBase}client/${emitted.file}`;
      activationUrls.add(file);
      for (const tag of activation.tags) {
        ctx.clientAssetManifest.islands[tag]!.activation = {
          file,
          ...(emitted.css.length === 0 ? {} : { css: emitted.css }),
          ...(activation.media === undefined ? {} : { media: activation.media }),
          ...(children === undefined ? {} : { children }),
        };
      }
    }

    ctx.clientAssetManifest.shared = ctx.clientAssetManifest.shared.filter(
      (url) => !activationUrls.has(url),
    );

    // The document stylesheet (S lane): the client entry chunk's emitted CSS
    // files, read from the same manifest the asset manifest consumes — or, for
    // an engine that generates its own sheet, the asset this build emitted
    // directly. Fail closed either way: a declared entry that emitted no
    // stylesheet would ship pages styled by nothing, silently.
    if (stylePlan && styleIntegration) {
      if (styleIntegration.provider.documentDelivery === 'generated') {
        const fileName = styleIntegration.documentRecord?.fileName;
        if (fileName === undefined) {
          throw buildError(
            ClientAssetErrorCode.STYLESHEET_MISSING,
            `The ${stylePlan.provider} style entry is enabled but the client build emitted no ` +
              'document stylesheet — the engine compiled no CSS for the declared sources, ' +
              'candidates or preflight layers. A missing document sheet is a build defect, ' +
              'never a silently unstyled page.',
          );
        }
        ctx.clientStyleAssets = [fileName];
      } else {
        const manifestPath = join(clientOutDir, '.vite', 'manifest.json');
        const viteManifest = await readViteClientManifest(manifestPath);
        ctx.clientStyleAssets = findClientEntryStyles(viteManifest, manifestPath);
        if (ctx.clientStyleAssets.length === 0) {
          throw buildError(
            ClientAssetErrorCode.STYLESHEET_MISSING,
            `The ${stylePlan.provider} style entry is enabled but the client build emitted no ` +
              `document stylesheet (manifest: ${manifestPath}) — the generated entry imports ` +
              `${styleIntegration.provider.documentSheetModule}, so a missing CSS asset is a ` +
              'build defect, never a silently unstyled page',
          );
        }
      }
      log.info(
        `${stylePlan.provider} document stylesheet emitted: ${ctx.clientStyleAssets.join(', ')}`,
      );
    }

    // The authored sheets' emitted files (S5-C): the SSR adapter declares each
    // as an external resource instead of inlining the bytes.
    ctx.clientStyleAssetFiles = new Map(
      [...styleAssetRecords.entries()].map(([key, record]) => [key, record.fileName]),
    );

    // M09-2e / #1803 shadow links + Alpha16 retained stylesheet delivery: join EVERY admitted
    // generated island's declared sheets to the client asset this build
    // emitted. The join is the ONE check that a declared link and the emitted
    // bytes agree — a declared sheet with no emitted asset fails the build
    // closed here, before any consumer can point at a missing resource. One
    // map, two consumers of the SAME plan: a shadow root's DSD template declares
    // its links (task4's channel), and a LIGHT root's sheet feeds the per-route
    // document fact (route-style-links.ts, seeded into the existing head
    // `styleLinks` sink). Delivery aliases are recorded too, because a page's
    // JSX may reference the delivered alias tag rather than the primary one.
    const islandStyleAssets = new Map<string, string[]>();
    for (const declaration of islandStyleDeclarations()) {
      const urls: string[] = [];
      const joinedSheets = new Set<string>();
      for (const specifier of declaration.specifiers) {
        // The declared sheet's asset is joined by its registry KEY, not by
        // importer attribution: a shadow edge is keyed by its sheet file, so a
        // sheet shared with a class island's authored import carries ONE
        // registry entry under whichever importer registered last — the
        // per-importer request list cannot be the join for a shared sheet
        // (open-dialog and open-dropdown share overlay-recipe.css). The
        // emitted asset is per key (content-addressed per sheet file), so the
        // declaration → asset join recomputes the same key the registration
        // used and reads the emission state directly.
        const key = styleRequestModuleId(
          declaration.moduleId,
          specifier,
          declaration.root === 'shadow'
            ? undefined
            : declaration.scopeTag === null
              ? undefined
              : (declaration.scopeTag ?? declaration.tagName),
        );
        const emitted = ctx.clientStyleAssetFiles.get(key);
        if (emitted === undefined) {
          throw buildError(
            ClientAssetErrorCode.STYLESHEET_MISSING,
            `Generated ${declaration.root} island <${declaration.tagName}> declares ` +
              `openElement.styles "${specifier}" but the client build emitted no ` +
              'stylesheet asset for it. A declared sheet is never silently dropped: fix the ' +
              'stylesheet edge or remove the declaration.',
          );
        }
        if (!joinedSheets.has(key)) {
          joinedSheets.add(key);
          urls.push(`${clientBase}client/${emitted}`);
        }
      }
      if (urls.length !== declaration.specifiers.length) {
        throw buildError(
          ClientAssetErrorCode.STYLESHEET_MISSING,
          `Generated ${declaration.root} island <${declaration.tagName}> declares ` +
            `${declaration.specifiers.length} stylesheet(s) but joined ` +
            `${urls.length} sheet file(s); a duplicated declared specifier cannot be ` +
            'told apart from its sibling, and the style plan and the declaration disagree.',
        );
      }
      if (urls.length === 0) {
        throw buildError(
          ClientAssetErrorCode.STYLESHEET_MISSING,
          `Generated ${declaration.root} island <${declaration.tagName}> is styled but ` +
            'produced no stylesheet URL; an unstyled island must not be rendered silently.',
        );
      }
      const meta = ctx.phase1.islandMeta[declaration.tagName] as
        | { tags?: readonly string[]; tagNames?: readonly string[] }
        | undefined;
      // The delivered tag set is the sidecar's own one-to-many list through the
      // ONE resolver (primary tag when the sidecar declares no aliases), so a
      // consumer that looks up the delivered tag never misses the sheet.
      for (const tag of resolveIslandDeliveryTags(
        declaration.tagName,
        meta?.tags,
        meta?.tagNames,
        declaration.tagName,
      )) {
        if (islandStyleAssets.has(tag)) continue;
        islandStyleAssets.set(tag, urls);
      }
    }
    setClientIslandStyleAssets(ctx, islandStyleAssets);

    // P-1b (2026-11-21): a generated shadow island's class tokens compile into
    // the build's ONE shared component stylesheet, and its DSD template must link
    // that sheet in addition to its authored `styles` assets — the class lane does
    // the same by construction, and without this a migrated shadow component
    // paints unstyled. The registry is the authority for "this module's tokens
    // reached the component sheet".
    // The registry is keyed by the bundler's absolute module id while the island
    // declaration records the SCAN's spelling of the same file; both are the same
    // module, so the lookup tries the declaration's spelling AND its real path
    // (the same fallback `islandStyleDeclarationFor` documents) instead of
    // assuming one root spelling.
    const moduleHasCandidates = (declaration: { moduleId: string }): boolean => {
      // The discovery pass registers with the compiler's STABLE module id; the
      // declaration records the scan's absolute path (and a symlinked root can
      // spell it differently). Normalizing the declaration through the same
      // function is what makes the two spellings one key.
      if (shadowCandidateRegistry.forModule(declaration.moduleId).length > 0) return true;
      try {
        return (
          shadowCandidateRegistry.forModule(
            stableModuleId(
              realpathSync(declaration.moduleId),
              root,
              findBuildWorkspaceRootOrUndefined(root),
            ),
          ).length > 0
        );
      } catch {
        return false;
      }
    };
    setClientIslandUtilityTags(
      ctx,
      new Set([
        ...islandStyleDeclarations()
          .filter(
            (declaration) => declaration.root === 'shadow' && moduleHasCandidates(declaration),
          )
          .map((declaration) => declaration.tagName),
        // A page-local GENERATED shadow component (P-2) has no island declaration:
        // its `styles` may be empty (TSX-only Tailwind), so the class-candidate
        // registry is the only fact that says "this shadow tree's utilities live in
        // the shared component sheet". Without this row such a component ships an
        // unstyled shadow root — measured on `router-ui-dogfood`'s tailwind probe.
        ...(ctx.phase1.staticComponents ?? [])
          .filter(
            (component) =>
              component.root === 'shadow' &&
              // `modulePath` is the SSR entry's project-relative `/app/...` spelling;
              // the registry is keyed by the compiler's stable id, so the probe's own
              // anchor is applied through the same function the registration used.
              shadowCandidateRegistry.forModule(
                stableModuleId(resolve(root, `.${component.modulePath}`), root),
              ).length > 0,
          )
          .map((component) => component.tagName),
      ]),
    );

    // The component stylesheet (alpha15 S lane): a discovered shadow-candidate
    // set whose entry emitted no CSS would ship unstyled shadow components —
    // fail closed instead. The candidates are THIS build's own discovered facts
    // (defect C: no other build's registry is consulted).
    const discoveredSheetCandidates = componentSheetCandidates();
    if (discoveredSheetCandidates.length > 0) {
      const componentSheetFile = styleIntegration?.componentRecord.fileName;
      if (componentSheetFile === undefined) {
        throw buildError(
          ClientAssetErrorCode.STYLESHEET_MISSING,
          'The compiler admitted class candidates but the client build emitted no ' +
            `component stylesheet — the ${stylePlan?.provider ?? 'style'} compile produced no ` +
            'CSS for the entry',
        );
      }
      ctx.componentStyleSheet = { fileName: componentSheetFile };
      log.info(
        `${stylePlan?.provider ?? 'style'} component stylesheet emitted: ${componentSheetFile} ` +
          `(${discoveredSheetCandidates.length} admitted class candidate(s))`,
      );
    }

    const { printBuildManifest } = await import('../vite/build-manifest.ts');
    printBuildManifest({ root, outDir, phase: 2, budget: ctx.phase3.manifestBudget });

    // S-C2/S-12 (and defect D): an island-free entry emitted no client bundle
    // worth shipping — its generated entry was the placeholder that imports the
    // document stylesheet only. Drop the JS half so the zero-client-JS contract
    // holds exactly as it does on the shortcut paths; every emitted style asset
    // stays (that is the whole point of the pass — including the Tailwind
    // document sheet and the shadow components' sheet), and nothing references
    // the removed files (no island entry exists to be script-tagged).
    if (styleOnlyEmission) {
      await rm(join(clientOutDir, 'islands'), { recursive: true, force: true }).catch(() => {});
      // Every style resource this build emitted, not just the authored `.css`
      // edges: an app whose only styles are the Tailwind entries must keep them
      // (the check below decides whether the app owns any style at all).
      const emittedStyleResources =
        styleAssetRecords.size +
        (ctx.clientStyleAssets?.length ?? 0) +
        (ctx.componentStyleSheet === null ? 0 : 1);
      if (emittedStyleResources === 0) {
        // No sheet on any server-rendered root either: this app is the pinned
        // zero-JS shape after all, so leave no trace.
        await removeClientDeliveryArtifacts(root, outDir);
        log.info('No server-rendered style edges - zero client JS output');
        return { manifest: null, files: [] };
      } else {
        log.info(
          `Style-only emission complete: ${emittedStyleResources} style asset(s), zero client JS`,
        );
      }
      // No client deliverable exists, so no client asset manifest is handed
      // back — exactly as the shortcut paths behave. Phase 3's script-tag and
      // island-manifest passes key off the manifest, and this app has neither.
      return {
        manifest: null,
        files: publicFiles
          .filter((name) => !name.startsWith('islands/'))
          .map((name) => `client/${name}`),
      };
    }
    return {
      manifest: ctx.clientAssetManifest,
      runtimePreloads,
      files: publicFiles.map((name) => `client/${name}`),
    };
  } catch (error) {
    log.error(`Client build failed: ${formatError(error)}`);
    throw error;
  }
}

export { buildClient };

/**
 * @openelement/router - CLI: SSG Build
 *
 * SSG rendering + post-processing.
 * Builds a self-contained SSR bundle via viteBuild(ssr:true, noExternal),
 * then imports it to render all pages to static HTML, and post-processes
 * island paths.
 *
 * Library module: exports buildSSG(), invoked from closeBundle() in the
 * open:build plugin (the `oe build` task of a generated project runs the
 * unified multi-phase build). ctx parameter is required (no globalThis
 * fallback).
 */

import { rm } from 'node:fs/promises';
import process from 'node:process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'pathe';
import { pathToFileURL } from 'node:url';
import { normalizePath } from 'vite';
import type {
  CompatibilityClassification,
  FrameworkOptions,
  HydrationStrategy,
  OpenElementPackageManifest,
  RouteEntry,
} from '../vite/framework.ts';
import type { EntryDescriptor, IslandDecl, StaticComponentDecl } from '@openelement/protocol/ssg';
import { ISLAND_ADMISSION } from '@openelement/protocol/island-admission';
import type { OpenElementBuildContext } from '../vite/build-context.ts';
import { phase1GeneratedHostFacts } from '../vite/internal/ssg/generated-host-facts.ts';
import { elementStyleLinksPlugin } from '../vite/internal/element-style-links.ts';
import { findBuildWorkspaceRootOrUndefined } from '../vite/workspace-alias.ts';
import {
  clientIslandStyleAssets,
  clientIslandUtilityTags,
} from '../vite/internal/island-style-build-assets.ts';
import {
  islandStyleDeclarations,
  registerIslandStyleDeclaration,
} from '../vite/internal/island-style-declarations.ts';
import {
  buildRouteDocumentStyleLinks,
  deliveredIslandStyleTags,
  islandStyleEntryLinks,
  setRouteDocumentStyleLinks,
  type RouteDocumentStyleLinks,
} from '../vite/internal/ssg/route-style-links.ts';
import {
  admittedTailwindDeclarations,
  buildPackageIslandDecls,
} from '../vite/internal/ssg/island-scanner.ts';
import { buildError, RouteScanErrorCode } from '../internal/error-codes.ts';
import {
  buildEntryDescriptor,
  fileToTagName,
  renderEntry,
  scanIslandMeta,
  scanIslands,
  scanRoutes,
  scanStaticComponents,
  ssgRender,
} from '../vite/internal/ssg/index.ts';
import { SsrRenderError } from '@openelement/element/build-utils';
import { createLogger, formatError } from '@openelement/element';
import { createSsgRenderEvidence } from './ssg-render.ts';
import { mdxPlugin } from '../vite/plugin-mdx.ts';
import { quoteGeneratedJavaScriptValue } from '../vite/internal/ssg/codegen-literals.ts';
import { formatDiagnosticLine, recordBuildDiagnostic } from '../vite/internal/build-diagnostics.ts';
import {
  generateCustomElementsPolyfill,
  generateSsrPolyfillBanner,
} from '../vite/internal/ssg/index.ts';
import { clearStyleRequests, compiledElementPlugin, stableModuleId } from '@openelement/compiler';
import {
  collectPackageIslandModuleSites,
  createGeneratedElementSiteResolver,
} from '../vite/generated-element-site.ts';
import type { RecipeModuleIslandSeed } from '../vite/internal/recipe-module-graph.ts';
import {
  createRecipeModuleGraphHost,
  recipeModuleGraphPlugin,
} from '../vite/internal/recipe-module-graph-plugin.ts';
import { serverStyleAssetPlugin } from '../vite/internal/style-assets.ts';
import {
  resolveViteServerComponentSource,
  serverComponentAdmissionTags,
} from '../vite/internal/server-component-host.ts';
import { normalizeViteAliases } from '../vite/alias-utils.ts';
import {
  CHUNK_SIZE_WARNING_LIMIT_KB,
  DEFAULT_ISLANDS_DIR,
  DEFAULT_OUT_DIR,
  DEFAULT_ROUTES_DIR,
} from '../vite/internal/paths.ts';

const log = createLogger('build-ssg');

/**
 * file:// URL for the dynamic import of the built SSR bundle (issue #1220,
 * M13). pathToFileURL percent-encodes spaces, `#`, `?`, and non-ASCII bytes
 * and handles Windows drive letters; string concatenation mis-resolved such
 * project paths. Same correct usage as internal/static-serve.ts.
 */
export function ssrBundleImportUrl(ssrBundlePath: string): string {
  return pathToFileURL(ssrBundlePath).href;
}

/**
 * Finalize a pure-static build's output (#953). The build-time SSR bundle in
 * \`dist/server\` must not survive a build that produced no request-time server
 * entry (no \`renderIntent 'dynamic'\` route and no action): the directory is
 * server code, and static hosting must never serve it. The removal therefore
 * has to be verifiable, not assumed:
 *
 *   - the request-time entry (\`dist/server/index.js\`) keeps the directory as
 *     deployable contract output and nothing is removed;
 *   - an absent directory is reported as nothing-to-remove, never as a removal;
 *   - a removal that raises, or that leaves the directory behind, fails the
 *     build with the underlying error — a stale bundle the build claims to have
 *     removed is exactly the state this boundary exists to prevent.
 *
 * @returns \`true\` only when the directory was present and is gone afterwards.
 */
export async function finalizePureStaticOutput(
  ssrOutDir: string,
  io: {
    exists?: (path: string) => boolean;
    remove?: (path: string) => Promise<void>;
    info?: (message: string) => void;
  } = {},
): Promise<boolean> {
  const exists = io.exists ?? existsSync;
  const remove = io.remove ?? ((path: string) => rm(path, { recursive: true, force: true }));
  const info = io.info ?? ((message: string) => log.info(message));
  if (exists(join(ssrOutDir, 'index.js'))) return false;
  if (!exists(ssrOutDir)) return false;
  let removalError: unknown = null;
  try {
    await remove(ssrOutDir);
  } catch (error) {
    removalError = error;
  }
  if (exists(ssrOutDir)) {
    const cause =
      removalError instanceof Error
        ? removalError
        : new Error(
            removalError === null
              ? 'the directory still exists after fs.rm(recursive, force)'
              : String(removalError),
          );
    throw new SsrRenderError(
      'pure-static build: the build-time SSR bundle (dist/server) could not be removed; ' +
        'server code must never ship to static hosting',
      cause,
    );
  }
  info('Pure-static build: removed build-time SSR bundle (dist/server)');
  return true;
}

const VIRTUAL_SSG_ENTRY_ID = 'virtual:open-ssg-entry';
const RESOLVED_SSG_ENTRY_ID = '\0' + VIRTUAL_SSG_ENTRY_ID;
interface BuildSSGOptions {
  root?: string;
  outDir?: string;
  routesDir?: string;
  islandsDir?: string;
  middleware?: FrameworkOptions['middleware'];
  islandTagNames?: string[];
  /** Phase 1 discoveries reused by the production BuildPlan path. */
  routes?: RouteEntry[];
  islandFiles?: string[];
  islandMeta?: Record<string, Partial<import('@openelement/protocol/ssg').IslandDecl>>;
  staticComponents?: StaticComponentDecl[];
  /**
   * The build's own module resolver (`this.resolve`), used only when
   * `staticComponents` was not supplied by Phase 1: the discovery walk needs the
   * bundler's reachability (relative, `package.json` imports, alias), and
   * without it the scan fails closed rather than falling back to a narrower
   * walk of its own.
   */
  resolve?: import('../vite/internal/module-graph-walk.ts').ModuleWalkResolver;
  packageManifests?: OpenElementPackageManifest[];
  /** CEM-derived compatibility classifications from Phase 1 auto-detection. */
  cemClassifications?: CompatibilityClassification[];
  /** #979: foreign WC tags discovered in page/island JSX (Phase 1). */
  foreignTags?: string[];
  /** @security Injected as raw HTML without sanitization */
  headExtras?: string;
  allowHeadExtrasScripts?: boolean;
  html?: { lang?: string; title?: string };
  layout?: FrameworkOptions['layout'];
  layouts?: FrameworkOptions['layouts'];
  upgradeStrategy?: HydrationStrategy;
  /** Page renderer; only native exists. Defaults to ctx.options.renderer. */
  renderer?: 'native';
  resolveAlias?: Record<string, string> | import('vite').Alias[];
  base?: string;
  /**
   * View Transitions API configuration.
   * When true (default), links the same-origin stylesheet that opts
   * prerendered HTML into cross-document View Transitions.
   * Set to false to disable.
   * @default true
   */
  viewTransition?: boolean;
  /**
   * Speculation Rules API configuration.
   * Enables browser prefetch/prerender of pages before the user navigates.
   * Can be a boolean (true = auto-generate from routes) or explicit rules.
   */
  speculation?: boolean | import('@openelement/protocol/ssg').SpeculationRulesOptions;
  /**
   * Policy for dynamic-route render failures during SSG.
   * See SsgRenderOptions.dynamicRouteFailure. Defaults to 'fail'.
   */
  dynamicRouteFailure?: 'fail' | 'warn';
}

/** Resolved inputs for the SSG entry descriptor (Phase 1 discoveries + Phase 3 options). */
interface SsgEntryDescriptorInputs {
  routes: RouteEntry[];
  routesDir: string;
  islandsDir: string;
  middleware?: FrameworkOptions['middleware'];
  islandTagNames: string[];
  islandFiles: string[];
  islandMeta: Record<string, Partial<IslandDecl>>;
  staticComponents: StaticComponentDecl[];
  packageManifests: OpenElementPackageManifest[];
  cemClassifications: CompatibilityClassification[];
  /** #979: foreign WC tags from the Phase 1 scan (defaults to none). */
  foreignTags?: string[];
  /** @security Injected as raw HTML without sanitization */
  headExtras?: string;
  allowHeadExtrasScripts?: boolean;
  html?: { lang?: string; title?: string };
  upgradeStrategy: HydrationStrategy;
  layout?: FrameworkOptions['layout'];
  layouts?: FrameworkOptions['layouts'];
  /** Page renderer — threaded from FrameworkOptions. */
  renderer?: 'native';
  /** Declared project locales — threaded from the build context. */
  i18n?: { locales: string[]; defaultLocale: string };
  /**
   * Per-route document stylesheet URLs for generated light-root islands
   * (derived in buildSSG before this builder runs; the descriptor carries it as
   * build-only data for the entry's head-style seed).
   */
  routeDocumentStyleLinks?: RouteDocumentStyleLinks;
}

/**
 * Derive the per-route document stylesheet URLs for generated light-root
 * islands (Alpha16 retained stylesheet delivery).
 *
 * The fact is a build product: ONE module walk over the page-route seeds records
 * per-module edges and compiler-referenced tags, then an in-memory closure per
 * route intersects those with the styled-island tag set and joins the Phase 2
 * emitted URLs. A walk boundary (bound stop, analysis failure) or a missing
 * bundler resolver makes the map partially derived, so it fails the build: an
 * under-linked page is a styled light root shipping without its sheet.
 */
async function deriveRouteDocumentStyleLinks(input: {
  ctx: OpenElementBuildContext;
  root: string;
  routesDir: string;
  routes: readonly RouteEntry[];
  islandMeta: Record<string, Partial<IslandDecl>>;
  resolve: import('../vite/internal/module-graph-walk.ts').ModuleWalkResolver | undefined;
}): Promise<RouteDocumentStyleLinks> {
  const declarations = islandStyleDeclarations();
  if (declarations.length === 0) return {};
  const tags = deliveredIslandStyleTags(
    declarations,
    input.islandMeta as Record<
      string,
      { tags?: readonly string[]; tagNames?: readonly string[] } | undefined
    >,
  );
  if (tags.light.size === 0) return {};
  if (input.resolve === undefined) {
    throw buildError(
      RouteScanErrorCode.DOCUMENT_STYLE_LINKS_INCOMPLETE,
      '[openElement] styled light-root generated islands need their document stylesheet links, ' +
        'but this build has no module resolver to derive the per-route fact (no Phase 1 ' +
        'resolver was supplied). Shipping the islands unstyled is not an option, so the build ' +
        'fails instead.',
    );
  }
  // A page module's OWN declared sheets (P-2b): resolved here from the carrier the
  // static scan filled, keyed by the page's tag, and reported per ROUTE because
  // that is where the document link list is consumed.
  const pageModuleStyleUrls = new Map<string, readonly string[]>();
  const pageTags = new Map<string, string>();
  const routeRoot = resolve(input.root, input.routesDir);
  for (const route of input.routes) {
    if (route.type !== 'page' || route.special) continue;
    pageTags.set(resolve(routeRoot, route.filePath), route.path);
  }
  for (const declaration of declarations) {
    // The declaration's `filePath` is the module's absolute id (a page module has
    // no islands-relative path), while a route is spelled project-relative. Both
    // are the same file, so the join normalizes through `resolve`.
    const routePath = pageTags.get(resolve(declaration.filePath));
    if (routePath === undefined) continue;
    const urls = clientIslandStyleAssets(input.ctx).get(declaration.tagName);
    if (urls !== undefined) pageModuleStyleUrls.set(routePath, urls);
  }
  const result = await buildRouteDocumentStyleLinks({
    root: input.root,
    routes: input.routes,
    routesDir: input.routesDir,
    resolve: input.resolve,
    lightIslandTags: tags.light,
    islandStyleUrls: clientIslandStyleAssets(input.ctx),
    ...(pageModuleStyleUrls.size === 0 ? {} : { pageModuleStyleUrls }),
  });
  for (const note of result.notes) {
    const envelope = {
      code: note.code,
      severity: 'warning',
      phase: 'build',
      message: note.message,
      ...(note.file === undefined ? {} : { file: note.file }),
    } as const;
    recordBuildDiagnostic(envelope);
    log.warn(formatDiagnosticLine(envelope));
  }
  if (result.incomplete) {
    throw buildError(
      RouteScanErrorCode.DOCUMENT_STYLE_LINKS_INCOMPLETE,
      '[openElement] route document stylesheet discovery was incomplete (the reported ' +
        'diagnostics name the module boundary), so some pages carrying a styled light-root ' +
        'generated island would ship without its sheet; the build fails instead of emitting an ' +
        'unstyled page.',
    );
  }
  return result.links;
}

/**
 * Build the SSG entry descriptor and sync its SSR admission plan into ctx.
 *
 * Single descriptor instantiation: the admission plan and the emitted SSG entry
 * code come from the same descriptor, and ctx.phase1.ssrAdmissionPlan is synced
 * from it so the render evidence (createSsgRenderEvidence) reads the same plan.
 *
 * inputs.cemClassifications must carry the Phase 1 CEM classifications: without
 * them the SSG admission plan falls back to the conservative package default
 * (client-only) for CEM 'ssr-capable' islands, diverging from the dev/SSR entry.
 */
export function buildSsgEntryDescriptor(
  inputs: SsgEntryDescriptorInputs,
  ctx: OpenElementBuildContext,
): EntryDescriptor {
  const descriptor = buildEntryDescriptor(inputs.routes, {
    routesDir: inputs.routesDir,
    islandsDir: inputs.islandsDir,
    middleware: inputs.middleware,
    ssg: true,
    islandTagNames: inputs.islandTagNames,
    islandFiles: inputs.islandFiles,
    islandMeta: inputs.islandMeta,
    staticComponents: inputs.staticComponents,
    packageManifests: inputs.packageManifests,
    cemClassifications: inputs.cemClassifications,
    foreignTags: inputs.foreignTags || [],
    headExtras: inputs.headExtras,
    allowHeadExtrasScripts: inputs.allowHeadExtrasScripts,
    html: inputs.html,
    upgradeStrategy: inputs.upgradeStrategy,
    layout: inputs.layout,
    layouts: inputs.layouts,
    declaredElementTags: ctx.phase1.declaredElementTags,
    declaredElementHostExports: ctx.phase1.declaredElementHostExports,
    declaredElementHostIdentities: phase1GeneratedHostFacts(ctx.phase1).declaredHostIdentities,
    renderer: inputs.renderer,
    i18n: inputs.i18n,
    routeDocumentStyleLinks: inputs.routeDocumentStyleLinks,
  });
  ctx.phase1.ssrAdmissionPlan = descriptor.ssrAdmissionPlan;
  return descriptor;
}

async function buildSSG(
  options: BuildSSGOptions = {},
  ctx: OpenElementBuildContext,
): Promise<void> {
  const root = options.root || ctx.phase3.root || process.cwd();
  const outDir = options.outDir || ctx.phase3.outDir || DEFAULT_OUT_DIR;
  const routesDir = options.routesDir || ctx.phase3.routesDir || DEFAULT_ROUTES_DIR;
  const islandsDir = options.islandsDir || ctx.phase3.islandsDir || DEFAULT_ISLANDS_DIR;
  const layout = options.layout ?? ctx.phase3.layout;
  const layouts = options.layouts ?? ctx.phase3.layouts;
  const renderer = options.renderer ?? ctx.options.renderer ?? 'native';

  // Read island metadata from ctx (no .openElement/ fallback)
  const islandTagNames = options.islandTagNames || ctx.phase1.islandTagNames || [];
  const islandMeta = options.islandMeta || ctx.phase1.islandMeta || {};
  const packageManifests = options.packageManifests || ctx.phase1.packageManifests || [];
  const metadataResolveAlias =
    options.resolveAlias ||
    (ctx.phase1.userResolveAlias as Record<string, string> | import('vite').Alias[] | undefined);

  // Read options from ctx
  if (!options.headExtras) options.headExtras = ctx.phase3.headExtras || undefined;
  if (options.allowHeadExtrasScripts === undefined) {
    options.allowHeadExtrasScripts = ctx.phase3.allowHeadExtrasScripts;
  }
  if (!options.html) options.html = ctx.phase3.html || undefined;
  if (!options.middleware) options.middleware = ctx.phase3.middleware || undefined;
  if (!options.upgradeStrategy) options.upgradeStrategy = ctx.phase3.upgradeStrategy;
  if (!options.base) options.base = ctx.phase3.base;
  if (options.viewTransition === undefined) options.viewTransition = ctx.phase3.viewTransition;
  if (!options.speculation) options.speculation = ctx.phase3.speculation || undefined;

  // The component stylesheet URL (alpha15 S lane): Phase 2 emitted one shared,
  // content-addressed asset for the compiler's shadow-root class candidates,
  // and its public address is base-joined exactly like the client asset
  // manifest's URLs — the DSD `<link>` and the client fetch adapter therefore
  // name one resource. Empty when the app declares no Tailwind entry or no
  // shadow candidates (the element seam then folds to no link).
  const componentStyleSheetUrls = ctx.componentStyleSheet
    ? [`${options.base}client/${ctx.componentStyleSheet.fileName}`]
    : [];
  // Every styled generated island, BOTH roots (F16). A shadow host's urls seed its
  // own DSD template; a LIGHT host's urls are also needed here because a light
  // child nested inside a shadow tree cannot declare anything itself — its content
  // lands in the ENCLOSING template, which finds the urls through this map. The
  // shadow-only filter that used to be here is what left a nested light card
  // unstyled.
  const styledShadowTags = new Set([
    ...deliveredIslandStyleTags(
      islandStyleDeclarations(),
      ctx.phase1.islandMeta as Record<
        string,
        { tags?: readonly string[]; tagNames?: readonly string[] } | undefined
      >,
    ).shadow,
    ...deliveredIslandStyleTags(
      islandStyleDeclarations(),
      ctx.phase1.islandMeta as Record<
        string,
        { tags?: readonly string[]; tagNames?: readonly string[] } | undefined
      >,
    ).light,
    // A page-local GENERATED shadow component (P-2) has no island declaration —
    // its identity is the sidecar's own tag — but its DSD template is a shadow
    // root that must declare its sheets like any other. Admitted here so the
    // entry seeds an island-entry row for it (an authored `styles` list when it
    // has one, the shared component sheet when it does not).
    ...(ctx.phase1.staticComponents ?? [])
      .filter((component) => component.root === 'shadow')
      .map((component) => component.tagName),
    // ...and its LIGHT page-local counterpart, whose sheet is lifted into whatever
    // template it is nested in.
    ...(ctx.phase1.staticComponents ?? [])
      .filter((component) => component.root === 'light')
      .map((component) => component.tagName),
  ]);
  // A generated shadow host has no emitted class static to carry the class
  // lane's `__oeUtilityClasses` fact, so the manifest declaration is the
  // build-time authority for "this component's shadow tree needs the app's
  // shared utility sheet".
  const utilityRequiredTags = new Set([
    // A page-local GENERATED shadow component (P-2) declares no `styles`: the
    // class-candidate registry is the only fact saying its utilities live in the
    // shared sheet. Phase 2 recorded it, so this channel carries it too.
    ...clientIslandUtilityTags(ctx),
    ...admittedTailwindDeclarations(ctx.phase1.packageManifests, ctx.phase1.packageIslandDecls)
      .filter((fact) => fact.required)
      .map((fact) => fact.tagName),
  ]);
  if (componentStyleSheetUrls.length > 0) {
    log.info(`Component stylesheet linked into DSD: ${componentStyleSheetUrls.join(', ')}`);
  }

  // Generate SSG entry code (all statically imported — no cycle with the
  // internal/ssg barrel, #847).
  const routes =
    options.routes ??
    (await scanRoutes(routesDir, '', {
      root,
      workspaceRoot: findBuildWorkspaceRootOrUndefined(root),
    }));
  const staticComponents =
    options.staticComponents ??
    (await (async () => {
      if (options.resolve === undefined) {
        // Reachability must be the BUNDLER's; see BuildSSGOptions.resolve.
        throw new Error(
          '[openElement] buildSSG needs staticComponents (Phase 1) or a resolver to ' +
            'discover them with the bundler’s own reachability',
        );
      }
      const staticScan = await scanStaticComponents({
        root,
        routesDir,
        islandsDir,
        routes,
        resolve: options.resolve,
      });
      // The walk's boundaries reach the developer the same way the plugin
      // path reports them (#1612): the envelope is recorded for the exit, and
      // the human line carries the `[CODE]` token. A truncated registry is a
      // reported fact, never a silent one.
      for (const diagnostic of staticScan.notes) {
        const envelope = {
          code: diagnostic.code,
          severity: 'warning',
          phase: 'build',
          message: diagnostic.message,
          ...(diagnostic.file !== undefined ? { file: diagnostic.file } : {}),
        } as const;
        recordBuildDiagnostic(envelope);
        log.warn(formatDiagnosticLine(envelope));
      }
      return staticScan.declarations;
    })());

  const islandsRoot = join(root, islandsDir);
  const ssgIslandFiles = options.islandFiles ?? (await scanIslands(islandsRoot));
  const ssgIslandTagNames =
    islandTagNames.length > 0 ? islandTagNames : ssgIslandFiles.map((f) => fileToTagName(f));
  const ssgIslandMeta: Record<string, Partial<IslandDecl>> = Object.keys(islandMeta).length > 0
    ? islandMeta
    : await scanIslandMeta(islandsRoot, ssgIslandFiles, root);
  // The SSG host may run its OWN island scan (the standalone `build` path passes no
  // pre-scanned meta), and that scan RESETS the style-declaration carrier — so the
  // PAGE-LOCAL generated components' declarations (P-2) are put back AFTER it. They
  // have no islands-dir entry for that scan to rediscover, so the reset would
  // otherwise drop a page-local component's sheet silently.
  for (const declaration of ctx.phase1.pageLocalStyleDeclarations ?? []) {
    registerIslandStyleDeclaration(declaration);
  }
  // Per-route document stylesheet links for generated LIGHT-root islands
  // (Alpha16 retained stylesheet delivery): ONE module walk + in-memory closure,
  // derived before the descriptor so the entry's literal data channel is never
  // stale. The carrier is the internal build fact; no public context field.
  const routeStyleLinks = await deriveRouteDocumentStyleLinks({
    ctx,
    root,
    routesDir,
    routes,
    islandMeta: ssgIslandMeta,
    resolve: options.resolve,
  });
  setRouteDocumentStyleLinks(ctx, routeStyleLinks);
  // Single descriptor instantiation: the SSR admission plan and the emitted
  // SSG entry code come from the same descriptor, so they can never diverge.
  // cemClassifications come from Phase 1 (plugin.ts buildStart auto-detection)
  // so the SSG plan matches the dev/SSR plan.
  const ssgDescriptor = buildSsgEntryDescriptor(
    {
      routes,
      routeDocumentStyleLinks: routeStyleLinks,
      routesDir,
      islandsDir,
      middleware: options.middleware,
      islandTagNames: ssgIslandTagNames,
      islandFiles: ssgIslandFiles,
      islandMeta: ssgIslandMeta,
      staticComponents,
      packageManifests,
      cemClassifications: options.cemClassifications || ctx.phase1.cemClassifications || [],
      // #979: foreign tags come from the same Phase 1 scan so the SSG plan
      // matches the dev/SSR plan (single descriptor instantiation).
      foreignTags: options.foreignTags || ctx.phase1.foreignTags || [],
      headExtras: options.headExtras,
      allowHeadExtrasScripts: options.allowHeadExtrasScripts,
      html: options.html,
      upgradeStrategy: options.upgradeStrategy || 'idle',
      layout,
      layouts,
      renderer,
      i18n: ctx.plugins.i18nOptions ?? undefined,
    },
    ctx,
  );
  // This is the exact server admission set the emitted entry registers: its
  // SSR-admitted islands plus its retained static components. Function-page
  // composition, the runtime nested-host expander, and the compiler must all
  // see the same set or a generated child can compile but remain an empty host
  // at render time.
  const ssrRenderableTags = serverComponentAdmissionTags(
    ssgDescriptor.staticComponents,
    ssgDescriptor.ssrAdmissionPlan.renderableTags,
  );

  // The native banner imports StyleSheet from @openelement/element.
  const ssgEntryCode = generateSsrPolyfillBanner() + '\n' + renderEntry(ssgDescriptor);
  // Bare specifiers resolve through the alias table this build ships —
  // normalizeViteAliases over ctx.phase1.userResolveAlias, the outer resolved
  // config's actual alias — and through the package manager's node_modules
  // layout. There is no separate import map to consult.

  try {
    const { build: viteBuild } = await import('vite');

    // the registry bookkeeping is this build's lifetime; the SSR
    // build's own compiled-element transforms re-register every request the
    // island graph carries.
    clearStyleRequests();

    // Handle alias - prefer CLI options, then ctx from Phase 1
    const alias = metadataResolveAlias;
    const viteResolveAlias = normalizeViteAliases(alias, root);

    // Build the self-contained SSR bundle via viteBuild + import(): the entry
    // is bundled, not loaded module-by-module.
    // noExternal ensures all dependencies are inlined into a single bundle,
    // so module-level variables are shared across the entire graph.
    const ssrOutDir = join(root, outDir, 'server');
    log.info(`Building SSR bundle -> ${ssrOutDir}`);
    // Client-only islands get stub modules — collect the normalized
    // module ids and the filePath -> tagName map in one pass (#847).
    const clientOnlyIslandIds = new Set<string>();
    const clientOnlyTagMap = new Map<string, string>();
    for (const [tag, meta] of Object.entries(ssgIslandMeta)) {
      if (meta.ssr !== false) continue;
      const file = ssgIslandFiles[ssgIslandTagNames.indexOf(tag)];
      if (!file) continue;
      const moduleId = normalizePath(resolve(root, islandsDir, file));
      clientOnlyIslandIds.add(moduleId);
      clientOnlyTagMap.set(moduleId, tag);
    }

    // Conflict detection: same tag must not be both SSR and client:only.
    const ssrTags = new Set(
      Object.entries(ssgIslandMeta)
        .filter(([, meta]) => meta.ssr !== false)
        .map(([tag]) => tag),
    );
    const conflictTags = [...clientOnlyTagMap.values()].filter((t) => ssrTags.has(t));
    if (conflictTags.length > 0) {
      throw new Error(
        `[openElement] SSR+client:only conflict detected for tags: ${conflictTags.join(', ')}. ` +
          'A tag cannot be both SSR-capable and client:only on the same page.',
      );
    }

    // ADR-0185 D-1/D-2/D-5 (PR2 B4): the SSR half of the cross-module recipe
    // graph. The SSR entry imports the island modules, and an island's emitted
    // module statically imports its child recipe modules — so this build must
    // compile them through the recipe lane and resolve the parent's tags through
    // the same authoritative facts the client half derived. The scan plugin's
    // `buildStart` runs before the first transform, exactly as in the client
    // build; the site resolver is built once and shared by both facts.
    const recipeModuleGraph = createRecipeModuleGraphHost();
    const recipeModuleWorkspaceRoot = findBuildWorkspaceRootOrUndefined(root);
    const generatedElementSite = createGeneratedElementSiteResolver(
      islandsDir,
      // Admission facts for the SSR compile come from the manifest set, not
      // from the client build's delivery narrowing: the generated entry pairs
      // an SSR-admitted package host producer regardless of whether a page uses
      // the tag, so every package module it may import must be admitted here or
      // the import cannot resolve.
      collectPackageIslandModuleSites(buildPackageIslandDecls(ctx.phase1.packageManifests ?? []), {
        root,
        workspaceRoot: recipeModuleWorkspaceRoot,
      }),
      // The same declared-tag provider the client and dev hosts pass (alpha16
      // tag-source slice): the SSR half must lower the very modules the client
      // half compiled, so the source order is shared.
      ctx.phase1.declaredElementTags,
      // An .mdx route's tag derives from its route-relative path.
      routesDir,
    );
    const recipeIslandSeeds = (): readonly RecipeModuleIslandSeed[] =>
      ssgIslandTagNames.map((tagName, index) => {
        const file = resolve(root, islandsDir, ssgIslandFiles[index] ?? `${tagName}.ts`);
        const site = generatedElementSite(stableModuleId(file, root, recipeModuleWorkspaceRoot));
        // Same root-kind rule the generated lane's class-candidate
        // registration uses: only an open shadow root reads the component sheet.
        return { file, rootKind: site?.root === 'shadow' ? 'shadow' : 'light' };
      });

    await viteBuild({
      configFile: false,
      root,
      logLevel: 'error',
      // The SSR bundle is a build-time artifact, not a deployable tree:
      // copying public/ into dist/server would duplicate every static asset
      // under /server/ (observed in www: CNAME, favicon, search-index).
      publicDir: false,
      build: {
        ssr: true,
        outDir: ssrOutDir,
        chunkSizeWarningLimit: CHUNK_SIZE_WARNING_LIMIT_KB,
        rollupOptions: {
          input: { entry: VIRTUAL_SSG_ENTRY_ID },
          // Suppress IMPORT_IS_UNDEFINED for optional route-module exports;
          // the generated code uses typeof checks which correctly handle
          // undefined exports.
          onwarn(warning, warn) {
            if (warning.code === 'IMPORT_IS_UNDEFINED') return;
            warn(warning);
          },
          output: {
            format: 'esm',
            // customElements polyfill must run before ESM imports.
            // Uses Map-backed define()/get(); renderToStringByName() looks up
            // components via customElements.get(tagName) during SSG rendering.
            // The HTMLElement stub is self-contained in @openelement/element.
            banner: generateCustomElementsPolyfill(),
          },
        },
      },
      // The generated SSR entry is a portable deployment artifact. Bundle all
      // runtime dependencies so the deploy target (Node, Workers or Bun via
      // the Nitro mount) never depends on the build machine's module
      // resolution.
      ssr: { noExternal: true },
      // Inject headExtras via Vite define: the generated entry code uses
      // __HEAD_EXTRAS__, replaced at build time. This avoids the Vite SSR
      // AsyncFunction syntax errors that large inline strings (with
      // backticks/${}) cause.
      define: options.headExtras
        ? { __HEAD_EXTRAS__: JSON.stringify(options.headExtras) }
        : { __HEAD_EXTRAS__: '""' },
      oxc: {
        // JSX automatic runtime, same reason as build-client.ts.
        // SSG build also processes .tsx island files for SSR rendering.
        jsx: {
          runtime: 'automatic',
          importSource: '@openelement/element',
        },
      },
      plugins: [
        // The component stylesheet URLs (alpha15 S lane): the generated entry
        // imports this module, which hands the emitted asset addresses to the
        // element runtime before the render pass (and at request-time startup,
        // because the module is bundled into dist/server/index.js).
        elementStyleLinksPlugin(
          componentStyleSheetUrls,
          islandStyleEntryLinks(
            clientIslandStyleAssets(ctx),
            styledShadowTags,
            componentStyleSheetUrls,
            utilityRequiredTags,
          ),
          // A server function page's compiled `render` calls `__ssr` directly and
          // so had no nested-host expander (F16). This is the same admission plan
          // the server-component compile uses, so a tag expandable there is
          // expandable at render time — one fact, one list.
          ssrRenderableTags,
        ),
        // MDX route support must mirror the outer plugin list (plugin.ts),
        // otherwise .mdx routes fail Phase 3 parse (the oxc transform treats
        // them as JS).
        // The routesDir keeps the compiled page tag aligned with the
        // path-derived registration tag the entry uses. The MDX transform
        // emits the compiled page module source, so it must run BEFORE the
        // compiler (both are enforce:'pre'; array order decides).
        mdxPlugin({ routesDir }),
        // ADR-0185 D-1/D-2: the same authoritative recipe graph the client build
        // derives, scanned from the SSR build's own island entries and resolver.
        // Mounted before the compiler so its `buildStart` facts are complete
        // before the first transform.
        recipeModuleGraphPlugin({
          root,
          ...(recipeModuleWorkspaceRoot === undefined
            ? {}
            : { workspaceRoot: recipeModuleWorkspaceRoot }),
          host: recipeModuleGraph,
          islandSeeds: recipeIslandSeeds,
        }),
        // Keep SSR lowering identical to the outer Vite and client builds;
        // this inline build has its own plugin list. The compiled modules
        // here register the same `.css` style edges the client build
        // intercepted — the SSR half of the protocol. The server function
        // component lane (alpha15) rides the same transform: nested
        // composition resolves through the host source resolver and admitted
        // component tags route nested hosts through `__ssr`.
        compiledElementPlugin({
          // Linked workspace packages sit outside the project root; without the
          // workspace anchor their absolute ids would land in the source maps.
          workspaceRoot: findBuildWorkspaceRootOrUndefined(root),
          // Route/island sources carry the island delivery policy statement;
          // the compiler admits it only through the injected descriptor.
          resolveServerComponentModule: (specifier, _importer, resolve) =>
            resolveViteServerComponentSource(specifier, resolve),
          // The union the entry's SSR registry carries — renderable islands
          // plus static compiled components (the same union
          // entry-orchestrator binds as the render's ssrRenderableTags), so a
          // function page's nested host rides the expansion a class page's
          // does.
          compiledTags: ssrRenderableTags,
          // The generated Native Custom Element site (M09-1b): the SSR build
          // must lower an admitted island's function default export to the
          // same generated class the client build emits. The SAME closure feeds
          // the recipe graph scan's root-kind facts.
          generatedElementSite,
          // ADR-0185 D-1/D-2 (PR2 B4): the recipe set + parent-side resolver
          // derived from the buildStart scan above; with no islands both stay
          // empty and the lanes keep their pre-slice refusals.
          generatedRecipeModule: (moduleId) =>
            recipeModuleGraph.current?.modules.get(moduleId) ?? null,
          generatedComponentModule: (specifier, importer) =>
            recipeModuleGraph.current?.resolve(specifier, importer) ?? null,
        }),
        // serves the server half of the style edge protocol — the
        // sheet adapter embeds the authored .css file's bytes, the same bytes
        // the client build emitted content-hashed, so the DSD text and the
        // client sheet cannot drift.
        serverStyleAssetPlugin({
          files: ctx.clientStyleAssetFiles,
          base: options.base ?? '/',
        }),
        // Virtual SSG entry module
        {
          name: 'open:virtual-ssg-entry',
          resolveId(id) {
            if (id === VIRTUAL_SSG_ENTRY_ID) return RESOLVED_SSG_ENTRY_ID;
          },
          load(id) {
            if (id === RESOLVED_SSG_ENTRY_ID) return ssgEntryCode;
          },
        },
        {
          name: 'open:ssg-client-only-island-stubs',
          enforce: 'pre',
          load(id) {
            const normalized = normalizePath(id.split('?')[0]);
            if (!clientOnlyIslandIds.has(normalized)) return;
            const tagName = clientOnlyTagMap.get(normalized) || 'open-client-only-stub';
            // Client-only stub marker uses an unbranded attribute.
            // SSR outputs <tag-name data-client-only="true"></tag-name>
            // Client runtime imports the real module and upgrades the element.
            return [
              `import { ${ISLAND_ADMISSION.exportName} } from '${ISLAND_ADMISSION.moduleSpecifier}';`,
              `export const tagName = ${quoteGeneratedJavaScriptValue(tagName)};`,
              `export const openElement = ${ISLAND_ADMISSION.exportName}({ ssr: false });`,
              `export default class OpenClientOnlyStub extends HTMLElement {
  connectedCallback() {
    if (!this.hasAttribute('data-client-only')) {
      this.setAttribute('data-client-only', 'true');
    }
  }
}`,
            ].join('\n');
          },
        },
      ],
      resolve: {
        preserveSymlinks: false,
        ...(ctx.phase1.ssrResolveExtensions === undefined
          ? {}
          : { extensions: ctx.phase1.ssrResolveExtensions }),
        ...(viteResolveAlias ? { alias: viteResolveAlias } : {}),
      },
    });
    log.info('SSR bundle built successfully');

    // Load the SSR bundle and run SSG rendering pipeline
    const ssrBundlePath = resolve(ssrOutDir, 'entry.js');
    const module = (await import(ssrBundleImportUrl(ssrBundlePath))) as Record<string, unknown>;

    if (!module.default) {
      throw new SsrRenderError(
        'virtual:open-ssg-entry',
        new Error('Failed to load server entry (no default export)'),
      );
    }

    // #1471: the document renders the client scripts. Phase 2 ran
    // before Phase 3 (client-before-SSG build order), so the client asset
    // manifest's entry URL is final here. Hand it to the entry once — every
    // render channel (the SSG GET handlers, renderRoute, the styled 404)
    // then resolves it into the document and serializes the final script
    // tag at document time. No post-build HTML injection. An empty entry
    // (no client bundle shipped) embeds nothing.
    const setRequestTimeClientScript = (
      module as {
        __setRequestTimeClientScript?: (
          src: string | null | undefined,
          islands?: NonNullable<typeof ctx.clientAssetManifest>['islands'],
          entryPreloads?: readonly string[],
        ) => void;
      }
    ).__setRequestTimeClientScript;
    setRequestTimeClientScript?.(
      ctx.clientAssetManifest?.entry ?? null,
      ctx.clientAssetManifest?.islands,
      ctx.clientAssetManifest?.entryPreloads,
    );
    if (ctx.clientAssetManifest?.entry) {
      log.info(`Client scripts embedded at render time from: ${ctx.clientAssetManifest.entry}`);
    }

    // Delegate to shared ssgRender() - zero Vite dependency from this point
    await ssgRender(
      module as Parameters<typeof ssgRender>[0],
      {
        root,
        outDir,
        base: options.base || '/',
        headExtras: options.headExtras,
        html: options.html,
        middleware: options.middleware,
        islandTagNames: ssgIslandTagNames,
        viewTransition: options.viewTransition,
        speculation: options.speculation as boolean | Record<string, unknown> | undefined,
        dynamicRouteFailure: options.dynamicRouteFailure,
      },
      createSsgRenderEvidence(ctx),
    );

    // #953: the SSR bundle in dist/server is a build-time-only artifact.
    // ssgRender() adds the request-time entry (dist/server/index.js) when the
    // project declares renderIntent 'dynamic' routes or any page exports an
    // action (hybrid static-GET pages still need the server for POST); for a
    // pure-static project nothing under dist/server is deployable, so remove
    // the directory instead of shipping the server bundle to static hosting.
    // finalizePureStaticOutput() is fail-closed: it logs the removal only when
    // the directory is verifiably gone and fails the build otherwise.
    await finalizePureStaticOutput(ssrOutDir);

    log.info('Static site generated -> ' + join(root, outDir));
  } catch (err) {
    const cause = err instanceof Error ? err : new Error(formatError(err));
    throw new SsrRenderError('SSG pipeline', cause);
  }
}

export { buildSSG };

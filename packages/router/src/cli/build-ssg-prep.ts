/**
 * SSG build-input preparation (extracted from build-ssg.ts).
 *
 * Resolves the BuildSSGOptions defaults, folds the Phase 1/Phase 3 build context
 * into the options, scans the routes/static components/islands the SSG entry
 * needs, derives the per-route document stylesheet links, builds the single SSG
 * entry descriptor and renders the entry code. Returns the prepared facts the
 * bundle/render phase consumes.
 */

import process from 'node:process';
import { join } from 'pathe';
import type {
  CompatibilityClassification,
  FrameworkOptions,
  HydrationStrategy,
  OpenElementPackageManifest,
  RouteEntry,
} from '../vite/framework.ts';
import type { IslandDecl, StaticComponentDecl } from '@openelement/protocol/ssg';
import type { OpenElementBuildContext } from '../vite/build-context.ts';
import { clientIslandUtilityTags } from '../vite/internal/island-style-build-assets.ts';
import {
  islandStyleDeclarations,
  registerIslandStyleDeclaration,
} from '../vite/internal/island-style-declarations.ts';
import {
  deliveredIslandStyleTags,
  setRouteDocumentStyleLinks,
} from '../vite/internal/ssg/route-style-links.ts';
import { admittedTailwindDeclarations } from '../vite/internal/ssg/island-scanner.ts';
import {
  fileToTagName,
  generateSsrPolyfillBanner,
  renderEntry,
  scanIslandMeta,
  scanIslands,
  scanRoutes,
  scanStaticComponents,
} from '../vite/internal/ssg/index.ts';
import { formatDiagnosticLine, recordBuildDiagnostic } from '../vite/internal/build-diagnostics.ts';
import { serverComponentAdmissionTags } from '../vite/internal/server-component-host.ts';
import {
  DEFAULT_ISLANDS_DIR,
  DEFAULT_OUT_DIR,
  DEFAULT_ROUTES_DIR,
} from '../vite/internal/paths.ts';
import { createLogger } from '@openelement/element';
import { scanSourcesForProject } from '../vite/internal/scan-module-sources.ts';
import type { CompilerProject } from '../vite/internal/compiler-project.ts';
import { buildSsgEntryDescriptor, deriveRouteDocumentStyleLinks } from './build-ssg-descriptor.ts';

const log = createLogger('build-ssg');

export interface BuildSSGOptions {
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

/** The build facts the SSG bundle/render phase consumes. */
export interface SsgPreparedInputs {
  root: string;
  outDir: string;
  routesDir: string;
  islandsDir: string;
  ssgIslandFiles: string[];
  ssgIslandTagNames: string[];
  ssgIslandMeta: Record<string, Partial<IslandDecl>>;
  componentStyleSheetUrls: string[];
  styledShadowTags: ReadonlySet<string>;
  utilityRequiredTags: ReadonlySet<string>;
  ssrRenderableTags: readonly string[];
  ssgEntryCode: string;
  metadataResolveAlias: Record<string, string> | import('vite').Alias[] | undefined;
}

/**
 * Resolve the SSG build inputs: option/context merge, route/static/island scans,
 * per-route document stylesheet links, the one SSG entry descriptor and the
 * emitted entry code.
 */
export async function prepareSsgInputs(
  options: BuildSSGOptions,
  ctx: OpenElementBuildContext,
  project?: CompilerProject,
): Promise<SsgPreparedInputs> {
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
      islandStyleDeclarations(ctx),
      ctx.phase1.islandMeta as Record<
        string,
        { tags?: readonly string[]; tagNames?: readonly string[] } | undefined
      >,
    ).shadow,
    ...deliveredIslandStyleTags(
      islandStyleDeclarations(ctx),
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
    // `root` anchors a RELATIVE routesDir (options/ctx spelling); the scanner
    // no longer carries a dead workspace anchor.
    (await scanRoutes(routesDir, '', { root }));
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
        // The fallback walk reads the SAME compiler project this build's SSR
        // bundle transform compiles in (DUP-01).
        sources: scanSourcesForProject(project),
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
    : await scanIslandMeta(islandsRoot, ssgIslandFiles, root, undefined, undefined, ctx);
  // The SSG host may run its OWN island scan (the standalone `build` path passes no
  // pre-scanned meta), and that scan RESETS the style-declaration carrier — so the
  // PAGE-LOCAL generated components' declarations (P-2) are put back AFTER it. They
  // have no islands-dir entry for that scan to rediscover, so the reset would
  // otherwise drop a page-local component's sheet silently.
  for (const declaration of ctx.phase1.pageLocalStyleDeclarations ?? []) {
    registerIslandStyleDeclaration(ctx, declaration);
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
    project,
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
      root,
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

  return {
    root,
    outDir,
    routesDir,
    islandsDir,
    ssgIslandFiles,
    ssgIslandTagNames,
    ssgIslandMeta,
    componentStyleSheetUrls,
    styledShadowTags,
    utilityRequiredTags,
    ssrRenderableTags,
    ssgEntryCode,
    metadataResolveAlias,
  };
}

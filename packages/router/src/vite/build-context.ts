/**
 * @openelement/router - openElement Build Context
 *
 * Shared mutable state for all openElement Vite plugins: one object that's
 * explicitly passed around, replacing scattered per-phase state.
 *
 * It is the IPC surface between build phases:
 * - Phase 1 (open:build) writes metadata -> ctx fields
 * - Phase 2 (build-client) reads metadata -> ctx fields
 * - Phase 3 (build-ssg) reads metadata -> ctx fields
 * - Sub-plugins (openContent, openI18n) write their data -> ctx fields
 *
 * ctx is passed via explicit parameter - no globalThis or module-level discovery.
 * use openElement() from @openelement/router for the recommended unified entry.
 *
 * Fields are grouped by Phase to improve type safety and maintainability.
 */

import { resetBuildStyles } from './internal/build-styles.ts';
import type { Alias, ResolvedConfig } from 'vite';
import type {
  CompatibilityClassification,
  FrameworkOptions,
  HydrationStrategy,
  OpenElementI18nContextOptions,
  OpenElementPackageManifest,
  RouteEntry,
} from './framework.ts';
import type { OpenElementI18nOptions } from './framework.ts';
import type { BuildManifest } from './build-manifest.ts';
import type {
  BuildArtifacts,
  BuildPlan,
  IslandDecl,
  SsrAdmissionPlan,
  StaticComponentDecl,
} from '@openelement/protocol/ssg';
import type { ClientAssetManifest } from '@openelement/protocol/client-assets';
import { DEFAULT_ISLANDS_DIR, DEFAULT_OUT_DIR, DEFAULT_ROUTES_DIR } from './internal/paths.ts';

export type Phase = 1 | 2 | 3;

class Phase1Meta {
  /** Cached routes from buildStart() for virtual entry regeneration */
  cachedRoutes: RouteEntry[] = [];

  /** Resolved module specifier of global `app/middleware.ts` when present. */
  globalMiddlewareModule: string | undefined = undefined;

  /**
   * Module ids (and query/clean variants) of adapter virtual `type: 'page'`
   * routes, so `directPagePlugin({ isAdapterPage })` lowers them in dev, SSG
   * and client inline builds outside `routesDir` or behind `virtual:` ids.
   */
  adapterPageModuleIds: string[] = [];

  /** Resolved module ids of every adapter virtual route (for dev SSR invalidation). */
  adapterRouteModuleIds: string[] = [];

  /** Compiled non-island components reachable from local page imports. */
  staticComponents: StaticComponentDecl[] = [];

  /** Compiler-proven delivery candidates before the client reachability selection. */
  compilerBehaviorDecls: IslandDecl[] = [];

  /** Island tag names discovered during route scanning (local islands) */
  islandTagNames: string[] = [];

  /** Relative file paths for local islands */
  islandFiles: string[] = [];

  /** True after a Phase-1 island scan populated `islandFiles`/`islandTagNames`. */
  islandsScanned = false;

  /**
   * The tags the app's modules declare EXPLICITLY in their island sidecar
   * (`openElement.tag`), keyed by the same stable module id the compiler
   * transform derives.
   *
   * The generated-element site resolver takes this map as its second source:
   * after a package manifest's declaration (the most explicit published
   * identity) and before the islands-directory path convention (the least
   * explicit). It is what admits a page-local component under a directory no
   * convention owns (the alpha16 tag-source slice). Empty until the Phase 1
   * scan runs; a rescan that finds different declarations replaces it.
   */
  declaredElementTags: ReadonlyMap<string, string> = new Map();
  /**
   * Page-local GENERATED components' declared sheets (P-2, 2026-11-21). The
   * island scan owns the style-declaration carrier's reset, so these records are
   * held here and re-registered after it — a page-local component has no
   * islands-dir entry for that scan to rediscover.
   */
  pageLocalStyleDeclarations: IslandStyleDeclaration[] = [];

  /**
   * The compiler-emitted SSR host producer export for the declared modules that
   * have one (`<Name>__ssrHost`), keyed by the same stable module id.
   *
   * It exists so a CONVENTION LAYOUT can be registered through the generated
   * host PAIR channel instead of as a bare class: a layout module has no island
   * declaration to derive a pair from, and a generated layout registered
   * class-only fails every render with PROGRAM_MISSING because a generated
   * element carries no Part Program. Absence means the layout is not a generated
   * element and keeps the class registration.
   */
  declaredElementHostExports: ReadonlyMap<string, string> = new Map();

  /** Local island metadata indexed by tag name. */
  islandMeta: Record<string, Partial<IslandDecl>> = {};

  /** Package manifests discovered from npm packages (explicit and scan-derived alike) */
  packageManifests: OpenElementPackageManifest[] = [];

  /**
   * Content version of the admitted manifest set (audit RK-08): the sorted
   * `packageName` + manifest content version rows of every admitted manifest.
   * The dev restart gate compares this string, so a manifest whose BYTES moved
   * restarts the server regardless of which object the previous admission
   * still holds. Empty until the first admission publishes.
   */
  packageManifestVersion = '';

  /** Package island declarations extracted from manifests */
  packageIslandDecls: IslandDecl[] = [];

  /**
   * The resolved admission mode (`packageIslands`): 'auto' (the default — the
   * scan derives the set) or 'manual' (derivation off). The client build reads
   * it to pick the unadmitted-package report's owner: under auto the scan
   * reports, under manual the discovery walk does.
   */
  packageAdmissionMode: 'auto' | 'manual' = 'auto';

  /** SSR admission plan produced before SSR entry generation. */
  ssrAdmissionPlan: SsrAdmissionPlan | null = null;

  /** CEM-derived compatibility classifications from the classifier. */
  cemClassifications: CompatibilityClassification[] = [];

  /**
   * #979: foreign custom-element tags discovered in
   * page/island JSX (visibility-only admission entries; no behavior change).
   */
  foreignTags: string[] = [];

  /** User-provided resolve.alias in its original format */
  userResolveAlias: Record<string, string> | Alias[] | null = null;
  /** Each inline build inherits the corresponding resolved Vite environment's extension order. */
  clientResolveExtensions: string[] | undefined;
  ssrResolveExtensions: string[] | undefined;

  /**
   * The browser-client resolve policy the resolved Vite config actually
   * carries, captured by the open plugin's `configResolved` hook: the
   * effective `resolve.conditions` list when it differs from Vite's client
   * defaults (empty otherwise — the client build then supplies its own client
   * defaults) and the `resolve.preserveSymlinks` choice. Read from the
   * client-scoped resolve options only, so SSR-only conditions can never
   * leak into browser resolution. The Phase 2 client build applies both
   * verbatim.
   */
  clientResolveConditions: string[] = [];
  clientPreserveSymlinks: boolean | undefined = undefined;
}

class Phase3Meta {
  /** Project root directory */
  root: string = '';

  /** Output directory (default: 'dist') */
  outDir: string = 'dist';

  /** Base URL path (default: '/') */
  base: string = '/';

  /** Middleware config from createOpenPlugin() options */
  middleware: FrameworkOptions['middleware'] | null = null;

  /** HTML document options from createOpenPlugin() options */
  html: { lang?: string; title?: string } | null = null;

  /** Island hydration strategy (default: 'idle') */
  upgradeStrategy: HydrationStrategy = 'idle';

  /** View Transitions enabled (default: true) */
  viewTransition: boolean = true;

  /** Speculation Rules config from createOpenPlugin() options */
  speculation: FrameworkOptions['speculation'] | null = null;

  /** Extra HTML to inject into <head> */
  headExtras: string = '';

  /** Build manifest budget thresholds in KB. */
  manifestBudget: NonNullable<FrameworkOptions['build']>['manifestBudget'] = undefined;

  /** Whether headExtras scripts were produced by structured injection APIs. */
  allowHeadExtrasScripts: boolean = false;

  /**
   * Whether the structured head scripts can dynamically create island hosts.
   * Static chrome scripts (`head.scripts[].injectsIslands: false`) keep
   * `allowHeadExtrasScripts` true for serialization while leaving this false,
   * so zero-island documents stay zero-JS and the client keeps the smaller
   * document catalogue.
   */
  headExtrasMayInjectIslands: boolean = false;

  /** Layout rendered around routes. */
  layout: FrameworkOptions['layout'] = undefined;

  /** Named route layouts selected by route meta. */
  layouts: FrameworkOptions['layouts'] = undefined;

  /** SSR noExternal patterns. Accept strings or serialized RegExp objects.
   * Callers should use the plain-object form `{ __type: 'RegExp', source, flags }`
   * rather than passing RegExp instances directly. */
  ssrNoExternal: (string | { __type: 'RegExp'; source: string; flags: string })[] = [];

  /** Routes directory */
  routesDir: string = DEFAULT_ROUTES_DIR;

  /** Islands directory */
  islandsDir: string = DEFAULT_ISLANDS_DIR;
}

/**
 * Normalize a project's locale declaration for the build context, or null when
 * no locales are declared. The default locale must be one of the declared
 * locales; it falls back to the first entry otherwise.
 */
function normalizeI18nOptions(
  options: OpenElementI18nOptions | undefined,
): OpenElementI18nContextOptions | null {
  const locales = (options?.locales ?? []).filter((locale): locale is string => Boolean(locale));
  if (locales.length === 0) return null;
  const requested = options?.defaultLocale;
  const unique = [...new Set(locales)];
  return {
    locales: unique,
    defaultLocale: requested && unique.includes(requested) ? requested : unique[0],
  };
}

/**
 * The build's shared mutable state: the resolved framework options, the
 * phase-1/phase-3 metadata, the sub-plugin data slots, and the production plan
 * and artifact records the release and deployment adapters read. One instance
 * is threaded through every adapter plugin for a build.
 */
export class OpenElementBuildContext {
  /** Canonical production plan computed once after Phase 1 discovery. */
  buildPlan: BuildPlan | null = null;

  /**
   * Phase 2 output (#1471): the client asset manifest — compile-time island
   * identity joined with the client build manifest and Rollup module
   * metadata. Null until the client build produces a client bundle.
   */
  clientAssetManifest: ClientAssetManifest | null = null;

  /**
   * Phase 2 output (alpha15 S lane): the document stylesheet's emitted files,
   * dist/client-relative, read from the client entry chunk's manifest record
   * (the Tailwind entry is the client entry's only CSS module). The build
   * links them into the Phase 3 head artifact — SSG pages and the
   * request-time server alike. Empty when the app declares no Tailwind entry.
   */
  clientStyleAssets: string[] = [];

  /**
   * Phase 2 output (alpha15 S lane): the emitted component stylesheet — the
   * CSS generated from the compiler's shadow-root class candidates, compiled
   * by the official Tailwind pipeline and content-addressed like the island
   * sheets. Phase 3 injects its URL into the SSR bundle
   * (`COMPONENT_STYLE_LINKS_DEFINE`), so every DSD template of a component
   * whose classes were admitted declares it as a marked external `<link>`.
   * Null when the app declares no Tailwind entry or no shadow candidates.
   */
  componentStyleSheet: { fileName: string } | null = null;

  /**
   * Phase 2 output (alpha15 S lane, S5-C): the emitted authored-sheet files,
   * keyed by the style-edge registry key (the sheet's resolved path). Phase 3
   * hands them to the SSR adapter, which then declares each authored sheet as
   * an external `<link>` in the DSD template instead of inlining its text.
   */
  clientStyleAssetFiles: Map<string, string> = new Map();

  /**
  /** Canonical result consumed by release evidence and deployment adapters. */
  buildArtifacts: BuildArtifacts | null = null;
  /**
   * The Phase 2 build-manifest report (client scan). Phase 2 owns the final
   * client output, so the Phase 3 report reads these measurements instead of
   * re-walking and re-gzipping the same chunks (audit S5-04).
   */
  phase2BuildManifest: BuildManifest | null = null;
  /** Phase 1: Route scanning & build metadata */
  readonly phase1: Phase1Meta = new Phase1Meta();

  /** Phase 3: SSG rendering state */
  readonly phase3: Phase3Meta = new Phase3Meta();

  /** Plugin data derived from framework configuration (i18n). */
  readonly plugins: {
    i18nOptions: OpenElementI18nContextOptions | null;
  } = {
    i18nOptions: null,
  };

  /** Resolved framework options with defaults applied (read-only after construction) */
  readonly options: FrameworkOptions;

  /** Tracks which build phases have completed. */
  private completed = new Set<Phase>();

  constructor(options: FrameworkOptions) {
    this.options = options;
    // Locale declaration is user configuration, not build state: it is
    // resolved once here so reset() (watch mode) cannot drop it, and refreshed
    // by refreshDerivedState() when a config file resolves later (#1411).
    this.plugins.i18nOptions = normalizeI18nOptions(options.i18n);
  }

  /**
   * Re-derive the plugin data that is a PROJECTION of the framework options.
   *
   * `openelement.config.ts` resolves after this context is constructed (the
   * plugin applies it in its `config` hook), so any state derived in the
   * constructor from `options` would otherwise keep the pre-file value and the
   * build would render with the wrong locale set. Called by the plugin's
   * `applyResolvedOptions` right after the merge.
   */
  refreshDerivedState(): void {
    this.plugins.i18nOptions = normalizeI18nOptions(this.options.i18n);
  }

  /** Mark a phase as complete, enforcing ordering constraints. */
  markComplete(phase: Phase): void {
    // Phases 2 (client build) and 3 (SSG) each require Phase 1 only —
    // closeBundle runs them 1 → 2 → 3 (#1471), so the SSG render pass and
    // the request-time artifact carry the final client asset addresses.
    if (phase === 2 && !this.completed.has(1)) {
      throw new Error('Phase 2 requires Phase 1 to be completed first');
    }
    if (phase === 3 && !this.completed.has(1)) {
      throw new Error('Phase 3 requires Phase 1 to be completed first');
    }
    this.completed.add(phase);
  }

  /** Check whether a phase has been completed. */
  isComplete(phase: Phase): boolean {
    return this.completed.has(phase);
  }

  /** Populate Phase 3 invariants from resolved Vite config and framework options. */
  populatePhase3(
    options: FrameworkOptions & {
      headExtras?: string;
      allowHeadExtrasScripts?: boolean;
      headExtrasMayInjectIslands?: boolean;
    },
    config: ResolvedConfig,
    ssrNoExternal: (string | { __type: 'RegExp'; source: string; flags: string })[],
  ): void {
    let base = config.base || '/';
    if (!base.endsWith('/')) base += '/';

    this.phase3.root = config.root;
    this.phase3.outDir = options.build?.outDir || DEFAULT_OUT_DIR;
    this.phase3.base = base;
    this.phase3.ssrNoExternal = ssrNoExternal;
    this.phase3.routesDir = options.routesDir || DEFAULT_ROUTES_DIR;
    this.phase3.islandsDir = options.islandsDir || DEFAULT_ISLANDS_DIR;
    this.phase3.middleware = options.middleware || null;
    this.phase3.html = options.html || null;
    this.phase3.upgradeStrategy = options.island?.upgradeStrategy || 'idle';
    this.phase3.viewTransition = options.viewTransition ?? true;
    this.phase3.speculation = options.speculation ?? null;
    this.phase3.headExtras = options.headExtras || '';
    this.phase3.manifestBudget = options.build?.manifestBudget;
    this.phase3.allowHeadExtrasScripts = options.allowHeadExtrasScripts || false;
    // Existing callers that only pass `allowHeadExtrasScripts` keep the
    // conservative full catalogue; explicit static chrome scripts pass false.
    this.phase3.headExtrasMayInjectIslands =
      options.headExtrasMayInjectIslands ?? this.phase3.allowHeadExtrasScripts;
    this.phase3.layout = options.layout;
    this.phase3.layouts = options.layouts;
  }

  /** Reset all mutable state (for watch mode / testing) */
  reset(): void {
    this.completed.clear();
    resetBuildStyles(this);
    this.clientStyleAssets = [];
    this.componentStyleSheet = null;
    this.clientStyleAssetFiles = new Map();
    this.buildPlan = null;
    this.clientAssetManifest = null;
    this.buildArtifacts = null;
    this.phase2BuildManifest = null;

    const userResolveAlias = this.phase1.userResolveAlias;
    const clientResolveExtensions = this.phase1.clientResolveExtensions;
    const ssrResolveExtensions = this.phase1.ssrResolveExtensions;
    const clientResolveConditions = this.phase1.clientResolveConditions;
    const clientPreserveSymlinks = this.phase1.clientPreserveSymlinks;
    const i18nOptions = this.plugins.i18nOptions;
    // NOTE: userResolveAlias and the captured environment resolve policies are NOT
    // reset - they are configuration captured from the resolved Vite config,
    // not build state. They're set in config()/configResolved() and must
    // persist through buildStart() for Phase 2 and 3 to use.
    Object.assign(this.phase1, new Phase1Meta(), {
      userResolveAlias,
      clientResolveExtensions,
      ssrResolveExtensions,
      clientResolveConditions,
      clientPreserveSymlinks,
    });
    Object.assign(this.phase3, new Phase3Meta());
    Object.assign(this.plugins, {
      // Declared locales come from the user's options and survive reset.
      i18nOptions,
    });
  }
}

import type { IslandStyleDeclaration } from './internal/island-style-declarations.ts';

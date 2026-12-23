/**
 * framework.ts - Framework, build, layout, routing, and plugin
 * metadata contracts.
 */

// --- Safe/Unsafe HTML Contract ------------------------------------

/** Branded type: a string that has been HTML-escaped (safe for text content) */
export type SafeHtml = string & { readonly __safeHtml: unique symbol };

/** Branded type: a string that is intentionally raw/untrusted HTML */
export type UnsafeHtml = string & { readonly __unsafeHtml: unique symbol };

/**
 * Escape a string for safe HTML text content or double/single-quoted attribute
 * insertion. Returns `str` unchanged with zero allocation when none of the five
 * HTML-significant characters (`&`, `<`, `>`, `"`, `'`) is present.
 */
export function escapeHtml(str: string): string {
  if (typeof str !== 'string') return '';
  const length = str.length;
  let last = 0;
  let out = '';
  for (let index = 0; index < length; index += 1) {
    const code = str.charCodeAt(index);
    let replacement: string;
    if (code === 38) replacement = '&amp;';
    else if (code === 60) replacement = '&lt;';
    else if (code === 62) replacement = '&gt;';
    else if (code === 34) replacement = '&quot;';
    else if (code === 39) replacement = '&#39;';
    else continue;
    if (last < index) out += str.slice(last, index);
    out += replacement;
    last = index + 1;
  }
  if (last === 0) return str;
  return last < length ? out + str.slice(last) : out;
}

/**
 * Escape an HTML attribute value.
 *
 * Delegates to `escapeHtml` so both share the exact five-character replacement
 * contract (consolidated in #633).
 *
 * Empty-value conventions remain intentionally distinct by design:
 * - `escapeHtml` returns '' for non-string input.
 * - `escapeAttrValue` (below) coerces via `String()` and is the boundary
 *   meant for unknown/variable attribute values.
 */
export function escapeAttr(value: string): string {
  return escapeHtml(value);
}

// --- Component layer & hydration ----------------------------------

/**
 * The delivery layer a component belongs to: fully static DSD markup
 * ('dsd-static'), DSD markup with a client island ('dsd-interactive'), a
 * client-only island with no SSR output ('pure-island'), or a light-DOM
 * element ('light-dom'). Recorded per component in the build manifest and
 * consumed by the hydration scheduler.
 */
export type ComponentLayer = 'dsd-static' | 'dsd-interactive' | 'pure-island' | 'light-dom';

/** Runtime list of supported hydration strategies; the single source of truth
 * for the `HydrationStrategy` union. Consumed by island/registry validation and
 * re-exported from the element root for app and build adapters. */
export const HYDRATION_STRATEGIES = ['load', 'idle', 'visible', 'only', 'none'] as const;
/** How an island is scheduled for hydration, or whether it hydrates at all. */
export type HydrationStrategy = (typeof HYDRATION_STRATEGIES)[number];
/** Where an island's resolved hydration strategy came from. */
export type StrategySource = 'default' | 'manifest' | 'component' | 'route';

// --- Blog / Content / i18n build types ----------------------------

/** Blog content directory and URL prefix in the build context. */
export interface OpenElementBlogOptions {
  contentDir?: string;
  basePath?: string;
}

/** A named group of navigation links in the build context. */
export interface OpenElementNavSection {
  section: string;
  items: Array<{ path: string; label: string; order?: number }>;
}

/** Header navigation link. */
export interface OpenElementHeaderNavLink {
  href: string;
  label: string;
}

/** Locale settings shared by build plugins. */
export interface OpenElementI18nContextOptions {
  locales: string[];
  defaultLocale: string;
  [key: string]: unknown;
}

/** Minimal build context interface that sub-plugins can use. */
export interface OpenElementBuildContextLike {
  plugins: {
    blogOptions: OpenElementBlogOptions | null;
    navSections: OpenElementNavSection[];
    headerNav: OpenElementHeaderNavLink[];
    sitemapOptions: Record<string, unknown> | null;
    i18nOptions: OpenElementI18nContextOptions | null;
    [key: string]: unknown;
  };
  /** Register plugin data by name. Protocol level uses loose typing;
   * concrete implementations should tighten the generic constraint. */
  registerPlugin(name: string, instance: unknown): void;
}

// --- Routing types ------------------------------------------------

/** Special file kinds the route scanner recognizes by filename: `renderer` and `middleware`. */
export type SpecialFileType = 'renderer' | 'middleware';

/** Locale-aware resolved path contract. */
export interface LocalePath {
  locale: string;
  path: string;
  localizedPath: string;
  isDefaultLocalePath: boolean;
}

/**
 * Layout declaration: `false` disables the layout entirely,
 * `'default'` uses the built-in layout, and the object form names a tag with the
 * module path that defines it (`import`, resolved like a
 * {@link FrameworkOptions.middleware.use} entry) plus the compiled layout
 * properties the router injects per route.
 */
export type LayoutConfig =
  | false
  | 'default'
  | {
      tagName: string;
      import: string;
      props?: Record<string, unknown>;
    };
type LayoutsConfig = Record<string, LayoutConfig | undefined>;

/**
 * One route admitted by the scanner: URL `path`, source `filePath`, the
 * route `type`, the generated variable name (`varName`) the entry binds it to,
 * and the optional registration tag. {@link RouteEntry.definePage} and
 * {@link RouteEntry.hasEnhancedForms} carry the two source-derived admission
 * facts the generated entries branch on.
 */
export interface RouteEntry {
  path: string;
  filePath: string;
  type: 'page' | 'api' | 'island' | 'special';
  varName: string;
  tagName?: string;
  /**
   * True when the route module's default export is a definePage() definition
   * (#960 — registration decoupling). The generated entry
   * registers the page class under the path-derived fallback tag and IGNORES
   * the tagName export for registration: on a definePage route the export
   * only names a content element. Plain element routes keep tagName as their
   * registration tag.
   */
  definePage?: boolean;
  /**
   * The server function component passed to `definePage(Component)`. The scanner
   * records a plain identifier only when this module declares and exports that
   * component. The generated entry renders it through the descriptor's compiled
   * render function without registering a custom element.
   */
  functionPage?: string;
  /** Source text captured during scanning when includeSource is enabled. */
  source?: string;
  /**
   * True when the page route source carries data-open-enhance (#569): the
   * client entry must ship the form-enhancement layer even when the
   * app has zero islands.
   */
  hasEnhancedForms?: boolean;
  special?: SpecialFileType;
  params?: string[];
}

// --- Framework Options --------------------------------------------

/**
 * Fetch middleware contract (#858): WinterCG shape,
 * dialect-free — no Hono/h3 context object. Composed at the handler boundary
 * in onion order (`use[0]` is outermost: it sees the request first and the
 * response last), so it runs with identical semantics in the dev server, the
 * `start` CLI, the e2e fixture server, and the Nitro production entry.
 *
 * A middleware may short-circuit by returning a Response without calling
 * `next()`, or post-process the Response that `next()` returns.
 *
 * Module contract: a Middleware is the DEFAULT EXPORT of a module referenced
 * from `middleware.use` by path (e.g. './app/middleware/auth.ts'). The
 * generated server entry imports the module, so the middleware may close over
 * module scope and import local helpers and third-party packages — it is a
 * real module in the server module graph, never serialized source.
 */
export type Middleware = (request: Request, next: () => Promise<Response>) => Promise<Response>;

/**
 * The adapter-facing framework options: where routes and islands
 * live, the default layout and named-layout declarations, the document
 * `<html>`/head injection channels, and the request-time middleware switches.
 *
 * Every field is optional; the adapter applies its documented default. This is
 * the type an application config file's default export is checked against, so
 * the rendered option table and the actual config surface cannot drift.
 */
export interface FrameworkOptions {
  /**
   * Omit this option to use the native renderer, the only supported renderer.
   * The configuration validator reports a migration error for the retired
   * `'lit'` value.
   */
  renderer?: 'native';
  /** Directory the route scanner walks, relative to the Vite root. Defaults to `app/routes`. */
  routesDir?: string;
  /** Directory island modules are discovered in. Defaults to `app/islands`. */
  islandsDir?: string;
  /**
   * How the build admits component packages whose modules the application
   * imports.
   *
   * - omitted or `'auto'` (the default): the scan derives the admitted set at
   *   scan time — every package-owned element module the app's routes, pages,
   *   layouts, islands and components really reach (bundler-resolved) is
   *   attributed to its owner package (nearest `package.json`), and a package
   *   with a valid OpenElement manifest is admitted. An array value merges with
   *   the derivation; an explicit entry outranks a derived claim when two
   *   packages claim the same tag.
   * - `'manual'`: derivation off — the pre-auto behavior. Nothing is admitted
   *   unless listed, and an imported-but-unlisted component package is
   *   reported with the explicit fix.
   * - `string[]`: admitted explicitly, on top of the derivation (auto mode).
   *
   * A package whose modules the app imports but which carries no valid
   * manifest is never admitted (there is nothing to admit) and is reported —
   * the one true mistake class the report keeps under auto.
   */
  packageIslands?: string[] | 'auto' | 'manual';
  /** Layout declaration; `false` disables the layout, `'default'` uses the built-in one. */
  layout?: LayoutConfig;
  /** Named layout declarations keyed by layout name. */
  layouts?: LayoutsConfig;
  /** Document `<html>` attributes: the `lang` the document declares and the default `<title>`. */
  html?: {
    lang?: string;
    title?: string;
  };
  /** SSR bundling switches; `noExternal` forces the named packages through the SSR bundle instead of an external import. */
  ssr?: {
    noExternal?: (string | RegExp)[];
  };
  /** Island defaults applied to every island the build discovers. */
  island?: {
    upgradeStrategy?: HydrationStrategy;
  };
  /** Build output switches: the output directory and the advisory manifest budgets. */
  build?: {
    /** Output directory for the build artifacts. Defaults to `dist`. */
    outDir?: string;
    /**
     * Advisory only: exceeded budgets print build-manifest warnings and never
     * fail the build; enforce them in your own build-output test.
     */
    manifestBudget?: {
      islandKB?: number;
      totalJsKB?: number;
      pageKB?: number;
    };
  };
  /** Enable the View Transitions API for client navigations. Defaults to true. */
  viewTransition?: boolean;
  /** Speculation Rules emission: `true` uses inline defaults, `"headers"` emits shared rules for root-hosted Pages builds, or pass prerender/prefetch URL lists, exclusions and an eagerness. */
  speculation?:
    | 'headers'
    | boolean
    | {
        prerender?: string[];
        prefetch?: string[];
        exclude?: string[];
        eagerness?: 'immediate' | 'moderate' | 'conservative';
      };
  /** Request-time middleware switches, composed outside the framework handler. */
  middleware?: {
    /** Built-in CORS middleware. Default-ON; pass `false` to disable. */
    cors?: boolean;
    /**
     * Static CORS allowlist data, serialized into the generated entry as JSON.
     * Mutually exclusive with {@link FrameworkOptions.middleware.corsOriginModule}.
     */
    corsOrigin?: string | string[];
    /**
     * Path to a module that default-exports
     * `(origin: string) => string | undefined`. The generated entry imports
     * the module — the callback is never serialized — so it may close over
     * module scope and import dependencies. Resolved with the same idiom as
     * `layout.import` (e.g. './app/cors-origin.ts'). Mutually exclusive
     * with `corsOrigin`.
     */
    corsOriginModule?: string;
    /** Emit and honor a per-request id header. Default-ON; pass `false` to disable. */
    requestId?: boolean;
    /** Log each request through the built-in logger. Default-ON; pass `false` to disable. */
    logger?: boolean;
    /** Attach the built-in security response headers. Default-ON; pass `false` to disable. */
    securityHeaders?: boolean;
    /** Content-Security-Policy emission: the policy string, nonce generation, and report-only mode. */
    csp?: {
      policy?: string;
      nonce?: boolean;
      reportOnly?: boolean;
    };
    /**
     * Fetch middleware chain (#858), composed around the
     * framework handler in onion order (`use[0]` outermost), outside all
     * built-in middleware above. Each entry is a MODULE PATH (same resolution
     * idiom as `layout.import`, e.g. './app/middleware/auth.ts') whose
     * default export is a {@link Middleware}; the generated entry emits
     * `import * as __mw_N from '<path>'` and composes `__mw_N.default` in
     * configured order.
     */
    use?: string[];
  };
}

// --- Compatibility types ------------------------------------------

/**
 * How far a discovered tag may participate in the build: 'ssr-capable' renders
 * and hydrates, 'client-only' ships to the browser without server output,
 * 'experimental-dom' is admitted with a downgraded guarantee, and 'rejected'
 * fails the build.
 */
export type CompatibilityTier = 'ssr-capable' | 'client-only' | 'rejected' | 'experimental-dom';

/**
 * The per-tag verdict the compatibility scanner records: the tier a discovered
 * tag was classified as, the human-readable `reason`, where the tag was found
 * (`source`), and the SSR/DSD/hydration facts the verdict was derived from.
 */
export interface CompatibilityClassification {
  tagName: string;
  tier: CompatibilityTier;
  reason: string;
  source: 'local' | 'package' | 'nested';
  modulePath?: string;
  ssr?: boolean;
  dsd?: boolean;
  hydrate?: string;
}

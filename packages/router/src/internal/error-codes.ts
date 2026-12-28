/**
 * @openelement/router — application-authoring, build-pipeline, and
 * serve-runtime error codes.
 *
 * Every failure raised by the authoring surface (direct page definitions, the
 * `openElement` island sidecar), the serve CLI, the optional-peer server adapters,
 * the island-delivery build pipeline, the Document seam, the `.mdx` pipeline,
 * the route/island scanners, the dynamic prerender, and the generated entry's
 * server runtime carries a stable code, a phase and a severity, exactly like
 * the element package's `OpenElementError` contract (decision 0053): a host
 * classifies any failure by its code and the CLI decides what to show without
 * pattern-matching message text.
 *
 * Phase follows the surface that raises the code: `validation` for the
 * authoring descriptors and the Document head contract (each one rejects an
 * author's data before any render work starts), `build` for the SSG
 * pipeline's build-time admission checks, and `ssr` for the generated
 * entry's request-time/startup runtime. One table per raising surface, so a
 * code points at one place in the pipeline.
 */

/**
 * Stable codes for the internal page-descriptor surfaces (the direct-page
 * transform helper and the server function page's render seam).
 */
export const PageErrorCode = {
  /**
   * The server function page render seam received a page whose render is
   * not a function (a malformed descriptor, or a route module whose default
   * export never went through the direct-page lowering).
   */
  FUNCTION_RENDER: 'OE_PAGE_FUNCTION_RENDER',
  /**
   * The server function page props carried the reserved `children` key. The
   * compiled `props.children` channel is trusted final HTML produced by the
   * COMPILER from the caller's own JSX children; page props come from loader
   * data, so a `children` key there is an injection attempt and is refused
   * before the render function runs.
   */
  FUNCTION_PROPS: 'OE_PAGE_FUNCTION_PROPS',
  /** The internal page descriptor is not an object, or carries a field the contract removed. */
  DESCRIPTOR_SHAPE: 'OE_PAGE_DESCRIPTOR_SHAPE',
  /** `renderIntent.mode` is neither `static` nor `dynamic`. */
  RENDER_MODE: 'OE_PAGE_RENDER_MODE',
} as const;

/** Direct file-route and route-table authoring diagnostics (Beta 3 spec 01). */
export const RouteAuthoringErrorCode = {
  /** Page route module has no default export (or a near-miss spelling). */
  MISSING_DEFAULT_EXPORT: 'OE-ROUTE-001',
  /** Route module exports both `action` and `actions`. */
  ACTIONS_CONFLICT: 'OE-ROUTE-002',
  /** API route module exports no uppercase HTTP method handler. */
  MISSING_API_METHOD: 'OE-ROUTE-003',
  /** A form targets a named action the route does not declare. */
  ACTION_UNKNOWN: 'OE-ROUTE-004',
  /** `_error.tsx` is missing its default export or is not a valid error-boundary function. */
  ERROR_BOUNDARY: 'OE-ROUTE-005',
  /** A `.tsx` page and a `.ts` API module claim the same route path. */
  FILE_CONFLICT: 'OE-ROUTE-006',
  /** A static dynamic route does not export `staticPaths`. */
  STATIC_PATHS_REQUIRED: 'OE-ROUTE-007',
  /** A dynamic route's `staticPaths()` returns duplicate parameter sets. */
  STATIC_PATHS_DUPLICATE: 'OE-ROUTE-008',
  /**
   * A static page (`render` omitted or `'static'`) explicitly exports route
   * middleware. Middleware is request-time only and static output bypasses it,
   * so D4 rejects the combination at compile time instead of silently dropping
   * the guard from the deployed page.
   */
  STATIC_MIDDLEWARE: 'OE-ROUTE-009',
  /**
   * `render` is a build-time page control export and must be declared locally
   * (`export const render = 'dynamic'` or `'static'`). A named re-export
   * (`export { render } from './mode'`, including aliases) is rejected so the
   * static analysis and runtime never disagree about the rendering mode.
   */
  RENDER_NOT_LOCAL: 'OE-ROUTE-010',
  /** Historical `_app`/`_middleware`/`_404`/`_500` file; migrate to the Beta 3 shape. */
  MIGRATE_FILES: 'OE-MIGRATE-001',
  /** Historical `app/islands/` directory; move components to `app/components/`. */
  ISLANDS_DIR: 'OE-MIGRATE-002',
} as const;

/** Stable codes for the island-delivery (and `openElement` sidecar) surface. */
export const IslandErrorCode = {
  /** Config is not an object, or carries a field outside the contract. */
  DESCRIPTOR_SHAPE: 'OE_ISLAND_DESCRIPTOR_SHAPE',
  /** `hydrate` / `media` disagree or name an unsupported strategy. */
  HYDRATE: 'OE_ISLAND_HYDRATE',
  /**
   * `tags`/`tagNames` are malformed or contradict each other, or a declared
   * `tag` contradicts the tag the island's own path derives.
   */
  TAGS: 'OE_ISLAND_TAGS',
  /** `exportNames` is malformed or names a tag outside the delivery set. */
  EXPORT_NAMES: 'OE_ISLAND_EXPORT_NAMES',
  /**
   * `styles` was declared on a SHADOW-root generated island that has no compiled
   * DSD host producer AND is not client-only. A server-rendered shadow island
   * needs the producer's template to declare the sheet in; a client-only island
   * (`ssr: false` / `hydrate: 'only'`) is admitted instead, because the compiler
   * emits the module-graph import the shell adopts (2026-11-20). The code name
   * is historical: the DSD link carrier itself landed in M09-2e.
   */
  STYLE_SHADOW_UNWIRED: 'OE_ISLAND_STYLE_SHADOW_UNWIRED',
  /**
   * `styles` was declared on a module that is not a light-root generated
   * island: the class lane owns `static styles` and an island that is not
   * compiled by the generated-element lane has no channel here.
   */
  STYLE_LANE_UNSUPPORTED: 'OE_ISLAND_STYLE_LANE_UNSUPPORTED',
} as const;

/** Stable codes for the serve CLI (`start`/`preview`). */
export const ServeErrorCode = {
  /** `--mode` is missing a value or names an unknown mode. */
  MODE: 'OE_SERVE_MODE',
} as const;

/**
 * Stable codes for adapter dependency failures. Native resolution runs in
 * the build phase; Hono uses the SSR phase. Native peers are optional and
 * must be installed by the app; Hono is a regular Router dependency, so a
 * missing Hono means a broken install. The caller classifies the failure by
 * code while the original resolution failure stays on `cause`.
 */
export const AdapterErrorCode = {
  /** The Native Vite adapter requires the Element runtime and the compiler. */
  NATIVE_PEER_MISSING: 'OE_ADAPTER_NATIVE_PEER_MISSING',
  /** The Hono adapter could not resolve `hono`, a regular dependency of `@openelement/router` (broken install). */
  HONO_MISSING: 'OE_ADAPTER_HONO_MISSING',
  /** `hono` resolved but its module threw while loading. */
  HONO_LOAD_FAILED: 'OE_ADAPTER_HONO_LOAD_FAILED',
} as const;

/**
 * Stable codes for the Document seam (`document.ts`). Phase `validation`:
 * the head is authored data, resolved per render, and a malformed field is
 * rejected the same way at build time and request time.
 */
export const DocumentErrorCode = {
  /** A page head field or structured-data value violates the Document contract. */
  HEAD_INVALID: 'OE_DOCUMENT_HEAD_INVALID',
} as const;

/**
 * Stable codes for the page SSR renderer seam
 * (`vite/internal/server-runtime/renderer-runtime.ts`). Phase `ssr`: the
 * native renderer fails closed before any render work starts.
 */
export const RendererErrorCode = {
  /** A host tag is not a valid custom element name. */
  TAG_INVALID: 'OE_RENDERER_TAG_INVALID',
  /** Nested island expansion exceeded the depth bound (cyclic composition). */
  DEPTH_BOUND: 'OE_RENDERER_DEPTH_BOUND',
  /** A host tag is not registered in the SSR registry. */
  TAG_UNREGISTERED: 'OE_RENDERER_TAG_UNREGISTERED',
} as const;

// Build-pipeline code tables: defined once in error-codes-build.ts, re-exported
// here so the registry keeps ONE authoritative import surface.
export {
  BrowserEntryBoundaryErrorCode,
  ClientAssetErrorCode,
  ClientBuildErrorCode,
  DeliveryErrorCode,
  DescriptorErrorCode,
  IslandEntryErrorCode,
  PackageAdmissionErrorCode,
  PackageComponentErrorCode,
  PackageIslandErrorCode,
  PresetErrorCode,
  RouteScanErrorCode,
  ScanSurfaceErrorCode,
  SsgDynamicErrorCode,
  SsgHygieneErrorCode,
  SsgRenderErrorCode,
  WorkspaceAnchorErrorCode,
} from './error-codes-build.ts';

// Error construction and diagnostics helpers (see error-codes-helpers.ts).
export {
  authoringError,
  buildError,
  describeError,
  errorCause,
  isMissingPeerError,
  serveError,
  UNPRINTABLE_ERROR,
} from './error-codes-helpers.ts';

/**
 * @openelement/router — application-authoring, build-pipeline, and
 * serve-runtime error codes.
 *
 * Every failure raised by the authoring surface (`definePage`,
 * `defineIslandConfig`), the serve CLI, the optional-peer server adapters,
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
 * Stable codes for the page-authoring surfaces
 * (`definePage` — class and server function forms — plus the server function
 * page's render seam).
 */
export const PageErrorCode = {
  /** First argument is not the compiled page element class (or component function). */
  NOT_COMPILED_CLASS: 'OE_PAGE_NOT_COMPILED_CLASS',
  /**
   * The server function page render seam received a page whose render is
   * not a function (a malformed descriptor, or a route module whose default
   * export never went through definePage's function branch).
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
  /** Descriptor is not an object, or carries a field the contract removed. */
  DESCRIPTOR_SHAPE: 'OE_PAGE_DESCRIPTOR_SHAPE',
  /** `route` intent is unsupported (`route.path`, mistyped `layout`). */
  ROUTE_INTENT: 'OE_PAGE_ROUTE_INTENT',
  /** `props`/`error` are present but are not projector functions. */
  PROJECTOR: 'OE_PAGE_PROJECTOR',
  /** `renderIntent.mode` is neither `static` nor `dynamic`. */
  RENDER_MODE: 'OE_PAGE_RENDER_MODE',
} as const;

/** Stable codes for the island-delivery surface (`defineIslandConfig`). */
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
 * Stable codes for the optional-peer server adapters (`vite/dev-server.ts`
 * and `hono-adapter.ts`). Phase `ssr`: the adapter cannot mount or serve until
 * the peer is installed, and the caller classifies the missing peer by code
 * while the original resolution failure stays on `cause`.
 */
export const AdapterErrorCode = {
  /** Dev mode was requested without `@hono/vite-dev-server` installed. */
  HONO_DEV_SERVER_MISSING: 'OE_ADAPTER_HONO_DEV_SERVER_MISSING',
  /**
   * `@hono/vite-dev-server` resolved but its module threw while loading
   * (a broken install, a failing transitive import, or module evaluation
   * throwing). Distinct from MISSING so a host does not tell the user to
   * install a package that is already present.
   */
  HONO_DEV_SERVER_LOAD_FAILED: 'OE_ADAPTER_HONO_DEV_SERVER_LOAD_FAILED',
  /** The Hono adapter was imported without the optional `hono` peer installed. */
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
  MdxErrorCode,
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

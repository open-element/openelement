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

import { OpenElementError } from '@openelement/element/authoring';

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
 * Stable codes for the island-delivery admission contract
 * (`vite/internal/ssg/delivery.ts`). Phase `build`: these reject a delivery
 * declaration while the build materializes the island manifests.
 */
export const DeliveryErrorCode = {
  /** A media query is not a non-empty, bounded, control-free string. */
  MEDIA_QUERY: 'OE_DELIVERY_MEDIA_QUERY',
  /** A tag list is missing/empty, or carries an invalid or duplicate tag. */
  TAGS: 'OE_DELIVERY_TAGS',
  /** `tags` and `tagNames` both resolve but disagree. */
  TAG_CONFLICT: 'OE_DELIVERY_TAG_CONFLICT',
  /** `exportNames` is not an object or names a tag outside the delivery set. */
  EXPORT_NAMES: 'OE_DELIVERY_EXPORT_NAMES',
} as const;

/**
 * Stable codes for the island entry admission checks
 * (`vite/internal/ssg/entry-generators.ts`). Phase `build`: one code per
 * entry field the generated client entry depends on.
 */
export const IslandEntryErrorCode = {
  /** An island module specifier fails the admission grammar. */
  MODULE_PATH: 'OE_ISLAND_ENTRY_MODULE_PATH',
  /** The island tag name is not a valid custom element name. */
  TAG_NAME: 'OE_ISLAND_ENTRY_TAG_NAME',
  /** The hydration strategy is not one of the delivered strategies. */
  STRATEGY: 'OE_ISLAND_ENTRY_STRATEGY',
  /** `media` presence/absence contradicts the chosen strategy. */
  MEDIA: 'OE_ISLAND_ENTRY_MEDIA',
  /** The single `exportName` is malformed. */
  EXPORT_NAME: 'OE_ISLAND_ENTRY_EXPORT_NAME',
} as const;

/**
 * Stable codes for the entry descriptor build
 * (`vite/internal/ssg/entry-descriptor.ts`). Phase `build`: these reject a
 * project configuration the generated entry could not honor.
 */
export const DescriptorErrorCode = {
  /** `middleware.corsOrigin`/`corsOriginModule` is not serializable or they conflict. */
  CORS: 'OE_DESCRIPTOR_CORS',
  /** A `middleware.use` entry is not a module path (string). */
  MIDDLEWARE_USE: 'OE_DESCRIPTOR_MIDDLEWARE_USE',
  /**
   * A route/renderer/middleware module path the generated entry cannot
   * embed: not a string, empty, or carrying control characters. The entry
   * quotes every specifier, so this gate only refuses values a module graph
   * cannot carry (a hand-built descriptor or a filename the scanner should
   * have rejected) — never a merely unusual-but-printable path.
   */
  MODULE_IMPORT: 'OE_DESCRIPTOR_MODULE_IMPORT',
  /** A stream route reaches an opaque renderer wrapper. */
  STREAM_RENDERER: 'OE_DESCRIPTOR_STREAM_RENDERER',
  /** Streaming conflicts with the compiled layout wrapper. */
  STREAM_LAYOUT: 'OE_DESCRIPTOR_STREAM_LAYOUT',
} as const;

/**
 * Stable codes for the SSG render pipeline (`vite/internal/ssg/ssg-render.ts`).
 * Phase `build`: these report the prerender pipeline failing, which fails the
 * whole build.
 */
export const SsgRenderErrorCode = {
  /** The SSR bundle does not export the `routeInfo` the pipeline requires. */
  ROUTE_INFO_MISSING: 'OE_SSG_ROUTE_INFO_MISSING',
  /** `routeInfo` resolved but enumerates no routes. */
  ROUTE_INFO_EMPTY: 'OE_SSG_ROUTE_INFO_EMPTY',
  /** The SSR bundle carries no dispatchable default app export. */
  APP_MISSING: 'OE_SSG_APP_MISSING',
  /** Prerendered static page routes returned non-200 and were not written. */
  STATIC_NON_200: 'OE_SSG_STATIC_NON_200',
  /** A prerender route path resolves outside the output directory. */
  PRERENDER_PATH_ESCAPED: 'OE_SSG_PRERENDER_PATH_ESCAPED',
  /**
   * A CSP policy was asked to ride a `<meta http-equiv>` in a shape that
   * element cannot carry: the report-only variant (which has no `http-equiv`
   * pragma at all) or a directive the meta delivery ignores. The static
   * delivery cannot honour it, so the build says which directives and which
   * delivery does instead of shipping a policy that is silently not enforced.
   */
  CSP_META_UNSUPPORTED: 'OE_SSG_CSP_META_UNSUPPORTED',
} as const;

/**
 * Stable codes for the client island build (`cli/build-client.ts`). Phase
 * `build`: these fire while the client build turns the admitted island set
 * into chunks — the identity pass pins every admitted island's declared
 * specifier to its actual module id, and the chunk grouping groups on those
 * ids only.
 */
export const ClientBuildErrorCode = {
  /**
   * A package island's declared specifier has no module id from the client
   * build's identity pass when chunk grouping runs — an internal ordering
   * bug; the build fails instead of grouping chunks on the raw specifier.
   */
  PACKAGE_IDENTITY_UNRESOLVED: 'OE_CLIENT_BUILD_PACKAGE_IDENTITY_UNRESOLVED',
  /**
   * The client build resolved the element runtime entry, but no ancestor of
   * the resolved module id carries a package.json naming the package
   * (#1544) — the shared runtime chunk would have to group by guessing, so
   * the build fails instead.
   */
  ELEMENT_RUNTIME_IDENTITY_UNRESOLVED: 'OE_CLIENT_BUILD_ELEMENT_RUNTIME_IDENTITY_UNRESOLVED',
  /**
   * The native generated client entry statically imports the element
   * runtime, yet the emitted client build groups no module under the
   * resolved package root (#1544) — the shared element-runtime chunk never
   * fired and per-island runtime copies would ship silently.
   */
  ELEMENT_RUNTIME_CHUNK_MISSING: 'OE_CLIENT_BUILD_ELEMENT_RUNTIME_CHUNK_MISSING',
  /**
   * The emitted client entry statically reaches the shared element-runtime
   * chunk (B2 gap (a)). The entry is the ONE chunk every page loads — island
   * manifest empty or not — so a static edge from it to the runtime makes the
   * runtime floor unavoidable on pages that declared no island, which is
   * exactly the download B2 exists to remove. The usual cause is the bundler
   * homing Vite's injected preload helper inside a lazily-loaded island chunk
   * that the entry then has to import; `vite-helper-chunk.ts` is the group
   * that prevents it, and this guard is what makes that group's absence fatal
   * instead of a silent regression to the pre-B2 graph.
   */
  ENTRY_STATIC_GRAPH_REACHES_RUNTIME: 'OE_CLIENT_BUILD_ENTRY_STATIC_GRAPH_REACHES_RUNTIME',
  /**
   * The emitted client graph carries Vite's injected preload helper modules,
   * but they are not homed in the single `vite-helper` chunk
   * (`vite-helper-chunk.ts`). Anywhere else — typically inside a lazily-loaded
   * island chunk — is the chunk layout that gives the entry a static edge to
   * that island (and through it to the runtime), so it fails rather than
   * shipping.
   */
  VITE_HELPER_CHUNK_MISSING: 'OE_CLIENT_BUILD_VITE_HELPER_CHUNK_MISSING',
  /**
   * A `.css` style edge resolved in the client or SSR build with no entry in
   * the compiler's style-edge registry, or whose sheet file cannot be read.
   * Either the intercepting plugin answered before the compiled-element
   * transform registered the edge (an internal ordering bug) or the sheet
   * file is missing — both defects; the build fails instead of letting
   * vite's CSS plugin handle the edge (the document-channel path a shadow
   * component's sheet can never use).
   */
  STYLE_ASSET_UNREGISTERED: 'OE_CLIENT_BUILD_STYLE_ASSET_UNREGISTERED',
  /**
   * The reachable client graph resolves `@openelement/element` under more
   * than one package root (a package vendoring its own nested runtime copy,
   * or a second install reached through the graph) — #1544's single-runtime
   * guarantee. Two roots mean two runtime instances ship: module state
   * (lifetimes, caches, claim cursors) splits between them and composition
   * across the boundary breaks in ways no later guard can see. Fail closed
   * before emission; the message names both roots and the module that
   * introduced the second one.
   */
  ELEMENT_RUNTIME_DUPLICATE_COPY: 'OE_CLIENT_BUILD_ELEMENT_RUNTIME_DUPLICATE_COPY',
} as const;

export const BrowserEntryBoundaryErrorCode = {
  /** Move the Node builtin behind a server loader or use a browser-safe module. */
  NODE_BUILTIN_IMPORT: 'OE_CLIENT_BUILD_BROWSER_ENTRY_NODE_BUILTIN',
  /** Move the marked module behind a server loader or import only its types. */
  SERVER_ONLY_IMPORT: 'OE_CLIENT_BUILD_BROWSER_ENTRY_SERVER_ONLY',
} as const;

/**
 * Stable codes for the Phase 2 client asset manifest
 * (`vite/client-asset-manifest.ts`) and the SSG post-processor's
 * manifest-keyed island chunk join (`vite/internal/ssg/build-postprocess.ts`).
 * Phase `build`: the client build's manifest is the single join between
 * compile-time island identity and the emitted client assets, so a missing,
 * corrupted, or incomplete record — an admitted island that cannot be
 * attributed to exactly one emitted module, a manifest that records more
 * than one client entry, and a delivery tag claimed by two islands — fails
 * the build instead of shipping silent or reordered identities.
 */
export const ClientAssetErrorCode = {
  /** dist/client/.vite/manifest.json is missing or unreadable. */
  MANIFEST_READ: 'OE_CLIENT_ASSET_MANIFEST_READ',
  /** The manifest exists but is not the JSON record the join requires. */
  MANIFEST_MALFORMED: 'OE_CLIENT_ASSET_MANIFEST_MALFORMED',
  /** The manifest records no emitted client entry file. */
  ENTRY_MISSING: 'OE_CLIENT_ASSET_ENTRY_MISSING',
  /** The manifest records several client entry files (no first-hit pick). */
  ENTRY_AMBIGUOUS: 'OE_CLIENT_ASSET_ENTRY_AMBIGUOUS',
  /** An admitted island matches no emitted module in the build graph. */
  ISLAND_UNMAPPED: 'OE_CLIENT_ASSET_ISLAND_UNMAPPED',
  /** An island identity matches several emitted modules (ambiguous package). */
  ISLAND_IDENTITY_AMBIGUOUS: 'OE_CLIENT_ASSET_ISLAND_IDENTITY_AMBIGUOUS',
  /**
   * A delivery tag is claimed by two island entries — even when both would
   * resolve to the same asset and strategy, tag ownership is one-to-one.
   */
  ISLAND_TAG_DUPLICATE: 'OE_CLIENT_ASSET_ISLAND_TAG_DUPLICATE',
  /**
   * The Tailwind entry is enabled but the client entry chunk emitted no
   * stylesheet — the document would ship unstyled (alpha15 S lane).
   */
  STYLESHEET_MISSING: 'OE_CLIENT_ASSET_STYLESHEET_MISSING',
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
 * Stable codes for the streaming pump
 * (`vite/internal/server-runtime/stream-runtime.ts`). Phase `ssr`: these
 * fire while the generated entry serves a streamed route — the payload
 * encoder, the deferred-field front gate, the timeout sweep, the Part
 * backfill pump, and the per-route shell gate.
 */
export const StreamErrorCode = {
  /** A seed attribute or Part frame encodes past the payload bound. */
  PAYLOAD_BOUND: 'OE_STREAM_PAYLOAD_BOUND',
  /** The loader data is not one plain object. */
  LOADER_NOT_OBJECT: 'OE_STREAM_LOADER_NOT_OBJECT',
  /** The route manifest declares past the field/Part budget. */
  MANIFEST_BUDGET: 'OE_STREAM_MANIFEST_BUDGET',
  /** A manifest-declared deferred field is absent from the loader data. */
  FIELD_MISSING: 'OE_STREAM_FIELD_MISSING',
  /** The loader data carries a thenable the manifest does not declare. */
  THENABLE_UNDECLARED: 'OE_STREAM_THENABLE_UNDECLARED',
  /** A deferred field did not settle within the policy timeout. */
  DEFERRED_TIMEOUT: 'OE_STREAM_DEFERRED_TIMEOUT',
  /** A resolved deferred range serializes past the payload bound. */
  RANGE_BOUND: 'OE_STREAM_RANGE_BOUND',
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

/**
 * Stable codes for the `.mdx` route pipeline (`vite/plugin-mdx.ts` and its
 * lowering module `vite/plugin-mdx-lower.ts`). Phase `build`: one code per
 * way an MDX route fails the build — the optional `marked` peer missing, the
 * route file unreadable, and the source outside the static Markdown subset.
 */
export const MdxErrorCode = {
  /** An `.mdx` route exists but the optional `marked` peer is not installed. */
  OPTIONAL_PEER_MISSING: 'OE_MDX_OPTIONAL_PEER_MISSING',
  /** The `.mdx` route file cannot be read from disk. */
  PAGE_UNREADABLE: 'OE_MDX_PAGE_UNREADABLE',
  /** The MDX source uses raw HTML, JSX, or ESM outside the static subset. */
  STATIC_CONTRACT: 'OE_MDX_STATIC_CONTRACT',
} as const;

/**
 * Stable codes for the package-island manifest admission
 * (`vite/internal/ssg/island-scanner.ts`). Phase `build`: these reject a
 * package manifest declaration the island build could not honor.
 */
export const PackageIslandErrorCode = {
  /** A package manifest declaration carries no `openElement.module`. */
  MODULE_MISSING: 'OE_PACKAGE_ISLAND_MODULE_MISSING',
  /** The declaration resolves `hydrate: 'media'` but declares no media query. */
  MEDIA_WITHOUT_DELIVERY: 'OE_PACKAGE_ISLAND_MEDIA_WITHOUT_DELIVERY',
  /** The declaration carries a media query but does not use media delivery. */
  DELIVERY_WITHOUT_MEDIA: 'OE_PACKAGE_ISLAND_DELIVERY_WITHOUT_MEDIA',
  /** A package on the scan list is not installed (its import misses entirely). */
  PACKAGE_MISSING: 'OE_PACKAGE_ISLAND_PACKAGE_MISSING',
  /** A declaration's `openElement.tailwind` block is malformed. */
  TAILWIND_SHAPE: 'OE_PACKAGE_ISLAND_TAILWIND_SHAPE',
  /** A declaration's `openElement.styles` list is not an admissible specifier list. */
  STYLES_SHAPE: 'OE_PACKAGE_ISLAND_STYLES_SHAPE',
} as const;

/**
 * Stable codes for the AUTO package admission derivation
 * (`vite/internal/ssg/derived-admission.ts`). Phase `build`.
 *
 * The coded ERROR is a failed build. The two coded WARNINGS carry their code
 * as a `[OE_PACKAGE_ADMISSION_…]` token in the diagnostic text — a warning is
 * not an OpenElementError, and the token keeps the classification contract
 * (a host matches by code, never by prose) for the report severity too.
 */
export const PackageAdmissionErrorCode = {
  /**
   * Two packages claim the same delivered tag and the derivation cannot pick
   * an owner (neither claimant is explicitly declared). Declare the intended
   * owner in `packageIslands` — an explicit entry outranks a derived claim.
   */
  TAG_CONFLICT: 'OE_PACKAGE_ADMISSION_TAG_CONFLICT',
  /**
   * A package-owned element module the app imports has no valid OpenElement
   * manifest, so it can never deliver (the one true mistake class the
   * unadmitted-package report keeps under auto). Fix the package (ship a
   * `manifest` export through its `./manifest` subpath) or stop expecting
   * component delivery from it.
   */
  MANIFEST_LESS: 'OE_PACKAGE_ADMISSION_MANIFEST_LESS',
  /**
   * A package element module is reached only through a dynamic `import()`,
   * which the scan-time reachability contract cannot prove. Declare the
   * package explicitly in `packageIslands` to admit it.
   */
  DYNAMIC_UNPROVEN: 'OE_PACKAGE_ADMISSION_DYNAMIC_UNPROVEN',
  /**
   * A module the derivation walked could not be read or analyzed (unreadable
   * source, or a semantic-analysis refusal), so it is excluded from the
   * derivation's evidence. Non-fatal, reported: the admitted set stays
   * derivable, and the exclusion is never silent.
   */
  MODULE_UNREADABLE: 'OE_PACKAGE_ADMISSION_MODULE_UNREADABLE',
  /**
   * A dynamic import the derivation reached could not be resolved, so its
   * package attribution is unproven. Non-fatal, reported with the importer
   * named; the admitted set is unchanged.
   */
  DYNAMIC_UNRESOLVED: 'OE_PACKAGE_ADMISSION_DYNAMIC_UNRESOLVED',
  /**
   * The derivation's evidence walk stopped at its module bound, so some
   * imported component packages may not be derived. Non-fatal, reported, and
   * graph-level (no single file owns it): the admitted set stays derivable
   * from what the walk did reach. Declare the packages explicitly in
   * `packageIslands` when certainty matters more than the bound.
   */
  MODULE_BOUND_EXCEEDED: 'OE_PACKAGE_ADMISSION_MODULE_BOUND_EXCEEDED',
} as const;

/**
 * Stable codes for the PRECOMPILED-component package consumer host
 * (`vite/internal/ssg/`, ADR-0186 §3.5). Phase `build`.
 *
 * These are the host-owned half of the component-package contract: the
 * compiler's `COMPONENT_ABI_DIAGNOSTIC` family reports what is wrong with a
 * package's `componentManifest`, and this family reports package I/O the
 * compiler must not perform (reading the manifest, resolving declared sheets).
 * Fired by the consumer build BEFORE any import row is emitted.
 */
export const PackageComponentErrorCode = {
  /**
   * A resolved package module carries the frozen recipe entry pattern but its
   * package ships no `componentManifest` (or ships a value without the declared
   * row), so the consumer cannot prove its ABI/runtime compatibility.
   * Rebuild the package so its `./manifest` module exports `componentManifest`.
   */
  MANIFEST_MISSING: 'OE_PACKAGE_COMPONENT_MANIFEST_MISSING',
  /**
   * A `componentManifest` row declares a sheet that does not resolve inside the
   * installed package. The style bytes/token values are not frozen, but a
   * DECLARED sheet must ship in the tarball; a missing one would render the
   * component unstyled with no build signal.
   */
  STYLES_MISSING: 'OE_PACKAGE_COMPONENT_STYLES_MISSING',
} as const;

/**
 * Stable codes for the buildStart scan lane's structured reporting
 * (`vite/plugin-scanners.ts` and the scanners under `vite/internal/ssg/`).
 * Phase `build`.
 *
 * Two severity tiers, per the two-level semantics of scan degradation: the
 * two UNAVAILABLE codes are fatal classes — the whole scan CHANNEL crashed,
 * so the build fails closed (log-before-throw through `reportScanFatal`)
 * instead of shipping a silently half-empty scan. The rest are per-item
 * degradation classes — one broken input (an unparseable manifest, an
 * unreadable module, a vanished file) is skipped with a structured reason
 * while the rest of the scan proceeds, and the reason reaches the developer
 * through the build-diagnostics envelope channel (#1612). Neither tier ever
 * swallows.
 */
export const ScanSurfaceErrorCode = {
  /** The CEM detection channel itself failed (not one bad manifest). */
  CEM_DETECTION_UNAVAILABLE: 'OE_SCAN_CEM_DETECTION_UNAVAILABLE',
  /** The foreign-tag scan channel itself failed (not one unreadable module). */
  FOREIGN_TAG_SCAN_UNAVAILABLE: 'OE_SCAN_FOREIGN_TAG_UNAVAILABLE',
  /** One package's custom-elements.json is present but unparseable. */
  CEM_MANIFEST_SKIPPED: 'OE_SCAN_CEM_MANIFEST_SKIPPED',
  /** One module could not be read during the foreign-tag source scan. */
  FOREIGN_TAG_MODULE_UNREADABLE: 'OE_SCAN_FOREIGN_TAG_MODULE_UNREADABLE',
  /** The configured routes directory does not exist. */
  ROUTES_DIR_MISSING: 'OE_SCAN_ROUTES_DIR_MISSING',
  /** A route file vanished between the directory listing and its stat. */
  ROUTE_FILE_VANISHED: 'OE_SCAN_ROUTE_FILE_VANISHED',
  /** A route module could not be read (vanished after the listing). */
  ROUTE_MODULE_UNREADABLE: 'OE_SCAN_ROUTE_MODULE_UNREADABLE',
  /**
   * A page route module carries no tagName export. An advisory, not a
   * defect: not every page route defines one (definePage pages resolve
   * their tag from the compiled Part Program).
   */
  ROUTE_TAG_NAME_MISSING: 'OE_SCAN_ROUTE_TAG_NAME_MISSING',
} as const;

/**
 * Stable codes for the SSG post-processor's hygiene channel
 * (`vite/internal/ssg/build-postprocess.ts` `cleanSsrArtifacts`). Phase
 * `build`: the cleanup never fails the build it cleans up after, but a
 * failure is reported with its code and the path instead of swallowed.
 */
export const SsgHygieneErrorCode = {
  /** The dist/assets listing failed; stale artifacts, if any, stay. */
  ASSETS_LIST_FAILED: 'OE_SSG_HYGIENE_ASSETS_LIST_FAILED',
  /** One stale artifact chunk could not be removed. */
  ARTIFACT_REMOVE_FAILED: 'OE_SSG_HYGIENE_ARTIFACT_REMOVE_FAILED',
  /** The hygiene pass itself failed in a way the steps above did not classify. */
  PASS_FAILED: 'OE_SSG_HYGIENE_PASS_FAILED',
} as const;

/**
 * Stable codes for the build workspace-anchor seam (`vite/workspace-alias.ts`
 * and its `vite/plugin-config.ts` consumer). Phase `build`: the anchor only
 * shapes identity strings (stable module ids, source maps, HMR error copy),
 * so a lookup failure degrades (identities stay unanchored) and is reported
 * as a coded warning — never fatal, never silent. A marker-less tree is the
 * legal absent, silenced by contract.
 */
export const WorkspaceAnchorErrorCode = {
  /** The ancestor walk could not probe for the marker (permissions, I/O). */
  LOOKUP_FAILED: 'OE_WORKSPACE_ANCHOR_LOOKUP_FAILED',
} as const;

/**
 * Stable codes for the route-file scanner
 * (`vite/internal/ssg/route-scanner.ts`). Phase `build`: these reject a
 * routes tree whose file grammar would generate a broken or shadowed entry.
 */
export const RouteScanErrorCode = {
  /** A content element's tag equals its definePage route's fallback tag (#971). */
  TAG_SHADOW: 'OE_ROUTE_SCAN_TAG_SHADOW',
  /** Two route files fold to the same bracket-grammar shape (#1029). */
  EQUIVALENT_FILES: 'OE_ROUTE_SCAN_EQUIVALENT_FILES',
  /** Two route files fold to the same generated identifier (#1029). */
  VAR_NAME_COLLISION: 'OE_ROUTE_SCAN_VAR_NAME_COLLISION',
  /**
   * The per-route document-stylesheet fact for styled light-root generated
   * islands could not be derived completely: the route module walk hit a
   * boundary (module bound, unreadable or unanalysable source) or the build has
   * no bundler resolver. An under-linked page ships a styled island without its
   * sheet, so the build fails closed instead of continuing with a partial map.
   */
  DOCUMENT_STYLE_LINKS_INCOMPLETE: 'OE_ROUTE_SCAN_DOCUMENT_STYLE_LINKS_INCOMPLETE',
} as const;

/**
 * Stable codes for the Tailwind entry seam (`vite/tailwind.ts`). Phase
 * `build`: the entry is an opt-in delivery (alpha9 C2 #1505; externalized in
 * the alpha15 S lane) — the app's declared style sources are compiled by the
 * OFFICIAL `@tailwindcss/vite` pipeline inside the client build and the
 * emitted stylesheet is linked in the document head, so the only failure this
 * seam owns is the peer's absence.
 */
export const PresetErrorCode = {
  /** The entry is enabled but `@tailwindcss/vite` is not resolvable. */
  TAILWIND_UNRESOLVABLE: 'OE_PRESET_TAILWIND_UNRESOLVABLE',
  /**
   * The application disabled the entry (`tailwind: false`) while an admitted
   * component declaration requires the compile. Fails closed: the
   * alternative is a component that ships without its presentation.
   */
  TAILWIND_REQUIRED_DISABLED: 'OE_PRESET_TAILWIND_REQUIRED_DISABLED',
  /**
   * A declaration's declared source is not package-relative, or names a file
   * the installed package does not carry.
   */
  TAILWIND_SOURCE_UNRESOLVED: 'OE_PRESET_TAILWIND_SOURCE_UNRESOLVED',
  /**
   * The application declares both `tailwind` and `unocss`. The style entry has
   * exactly one compiling engine and the winner must not depend on key order.
   */
  STYLE_PROVIDER_CONFLICT: 'OE_PRESET_STYLE_PROVIDER_CONFLICT',
  /**
   * An admitted component requires a utility dialect the selected provider
   * does not implement. Checked before any compile: the alternative is a
   * half-styled component.
   */
  STYLE_DIALECT_UNSUPPORTED: 'OE_PRESET_STYLE_DIALECT_UNSUPPORTED',
  /**
   * The UnoCSS entry is enabled but the `unocss` package is not resolvable
   * from the application.
   */
  UNOCSS_UNRESOLVABLE: 'OE_PRESET_UNOCSS_UNRESOLVABLE',
  /**
   * The project's own `uno.config.ts` (or the declared config path) cannot be
   * loaded, or does not export the configuration shape the loader expects.
   */
  UNOCSS_CONFIG_UNLOADABLE: 'OE_PRESET_UNOCSS_CONFIG_UNLOADABLE',
  /**
   * The UnoCSS compile produced no CSS for a sheet that cannot be empty: the
   * provider is enabled and candidates were admitted, so an empty result is a
   * defect of the adapter, never a silently unstyled document.
   */
  UNOCSS_EMPTY_COMPILE: 'OE_PRESET_UNOCSS_EMPTY_COMPILE',
  /**
   * The declared UnoCSS config path is not app-relative, or names a file the
   * project does not carry.
   */
  UNOCSS_CONFIG_UNRESOLVED: 'OE_PRESET_UNOCSS_CONFIG_UNRESOLVED',
  /**
   * A declared UnoCSS `theme` source carries Tailwind's `@theme` at-rule,
   * which UnoCSS does not compile: the roles would be silently absent.
   */
  UNOCSS_THEME_SOURCE_INCOMPATIBLE: 'OE_PRESET_UNOCSS_THEME_SOURCE_INCOMPATIBLE',
} as const;

/**
 * Stable codes for the dynamic-route prerender pipeline
 * (`vite/internal/ssg/ssg-dynamic.ts`, with the route-parameter admission of
 * `vite/internal/ssg/ssg-helpers.ts`). Phase `build`: a failed dynamic page
 * is a failed build (or a skipped page under the `warn` policy).
 */
export const SsgDynamicErrorCode = {
  /** A route parameter has no value to substitute. */
  PARAM_MISSING: 'OE_SSG_PARAM_MISSING',
  /** A route parameter value fails the traversal/control-character screen. */
  PARAM_UNSAFE: 'OE_SSG_PARAM_UNSAFE',
  /** The dynamic render pass failed and the failure policy is `fail`. */
  RENDER_FAILED: 'OE_SSG_RENDER_FAILED',
  /** A rendered page returned a failure status instead of page HTML. */
  RENDER_STATUS: 'OE_SSG_RENDER_STATUS',
} as const;

/**
 * One authoring-contract failure: `OpenElementError` with the shared
 * `validation` phase and `error` severity, so callers classify by code and
 * never by message text.
 */
export function authoringError(code: string, message: string): OpenElementError {
  return new OpenElementError(message, {
    code,
    phase: 'validation',
    severity: 'error',
    recoverable: false,
  });
}

/**
 * One build-pipeline failure: `OpenElementError` with the shared `build`
 * phase and `error` severity, so a build admission check is catchable by
 * code exactly like the authoring surfaces. `cause` preserves the wrapped
 * underlying failure for diagnostics.
 */
export function buildError(
  code: string,
  message: string,
  options: { cause?: Error } = {},
): OpenElementError {
  return new OpenElementError(message, {
    code,
    phase: 'build',
    severity: 'error',
    recoverable: false,
    ...(options.cause ? { cause: options.cause } : {}),
  });
}

/**
 * One serve-runtime failure: `OpenElementError` with the shared `ssr` phase
 * and `error` severity, so a request-time (or generated-entry startup)
 * failure is catchable by code exactly like the authoring and build
 * surfaces. The message text is carried verbatim from the raising site —
 * the wire frames and the CLI keep matching on it.
 */
export function serveError(
  code: string,
  message: string,
  options: { cause?: Error } = {},
): OpenElementError {
  return new OpenElementError(message, {
    code,
    phase: 'ssr',
    severity: 'error',
    recoverable: false,
    ...(options.cause ? { cause: options.cause } : {}),
  });
}

/** The one marker a diagnostic emits when a thrown value has no safe text form. */
export const UNPRINTABLE_ERROR = '<unprintable error>';

/**
 * Describe an arbitrary thrown value for a diagnostic without ever throwing.
 *
 * An `Error` message is preferred (it is the producer's own text); a
 * null-prototype throwable or an object whose `toString` throws would make a
 * bare `String(value)` throw a SECOND time from inside the catch that is
 * reporting the first failure, so both the message read and the fallback
 * coercion are guarded. The last resort is {@linkcode UNPRINTABLE_ERROR} —
 * diagnostics must degrade, never break the stream or the CLI exit path.
 */
export function describeError(value: unknown): string {
  try {
    if (value instanceof Error) {
      const message: unknown = value.message;
      if (typeof message === 'string' && message !== '') return message;
    }
  } catch {
    // A hostile `message` getter (or a throwing Symbol.hasInstance) falls
    // through to the safe coercion below.
  }
  try {
    return String(value);
  } catch {
    return UNPRINTABLE_ERROR;
  }
}

/**
 * Coerce an arbitrary catch value to the `Error` a `cause` field accepts,
 * preserving the original value on `cause` and never invoking a hostile
 * `toString` without a guard.
 */
export function errorCause(value: unknown): Error {
  if (value instanceof Error) return value;
  return new Error(describeError(value), { cause: value });
}

/**
 * Whether a failed dynamic import means the OPTIONAL PEER ITSELF is not
 * installed.
 *
 * Node reports `ERR_MODULE_NOT_FOUND` for any unresolved specifier, including
 * a transitive dependency missing from an installed peer. Only a cause that
 * names the peer's own specifier in quotes is the "install this package"
 * condition; everything else is an installed-but-broken peer
 * ({@linkcode AdapterErrorCode.HONO_LOAD_FAILED} and friends). The cause chain
 * is walked because ESM loaders and test runners may wrap the resolution
 * failure; a hostile `code`/`message`/`cause` accessor simply classifies as
 * not-missing.
 */
export function isMissingPeerError(cause: unknown, specifier: string): boolean {
  let current: unknown = cause;
  for (let depth = 0; depth < 8; depth += 1) {
    if (current === null || current === undefined) return false;
    let code: unknown;
    let message: unknown;
    try {
      const record = current as { code?: unknown; message?: unknown; cause?: unknown };
      code = record.code;
      message = record.message;
    } catch {
      return false;
    }
    if (code === 'ERR_MODULE_NOT_FOUND') {
      if (typeof message !== 'string') return true;
      return message.includes(`'${specifier}'`) || message.includes(`"${specifier}"`);
    }
    try {
      current = (current as { cause?: unknown }).cause;
    } catch {
      return false;
    }
  }
  return false;
}

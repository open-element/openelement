/** The artifact schema version this module reads and writes. */
export const BROWSER_ENTRY_GRAPH_SCHEMA_VERSION = 2;

/** The artifact's discriminator. */
export const BROWSER_ENTRY_GRAPH_KIND = 'open-browser-entry-graph';

/**
 * The artifact path RELATIVE to the client build's outDir — the same
 * directory and trust class as Vite's own `.vite/manifest.json`, Git-ignored
 * build output (`dist/`), and never a tracked generated surface.
 */
export const BROWSER_ENTRY_GRAPH_ARTIFACT_FILE = '.vite/oe-browser-entry-graph.json';

/** The producer package recorded in every artifact. */
export const BROWSER_ENTRY_GRAPH_PRODUCER = '@openelement/router';

/**
 * The client build emits style assets with ids of the form
 * `\0oe-style-asset:<base64url(registry key)>.js`. The registry key is the
 * sheet file's ABSOLUTE path plus the optional light-root scope tag (NUL
 * separator), so the raw id is machine-path-bearing by construction and must
 * be decoded and re-anchored before publication.
 */
export const STYLE_ASSET_VIRTUAL_MODULE_PREFIX = '\0oe-style-asset:';

/**
 * `\0` module ids the artifact may keep verbatim. Everything else in the
 * `\0` namespace is UNKNOWN: a virtual id can embed an absolute path, so an
 * unrecognized one is reported incomplete by the writer and treated as
 * malformed by the checker — it is never published opaque. Adding a bundler or
 * plugin virtual id extends this frozen set together with its review and its
 * machine-independence argument.
 */
export const VERBATIM_VIRTUAL_MODULES: ReadonlySet<string> = new Set([
  '\0empty-preact-rts',
  '\0oe-tailwind-components.js',
]);

/** `\0virtual:<name>`: plugin-namespaced virtuals carry no path segments. */
export const VIRTUAL_PLAIN_ID: RegExp = /^[A-Za-z0-9_.:-]+$/u;

/** Bundler-owned helper roots whose tail must still be a clean relative path. */
export const VIRTUAL_HELPER_ROOTS: readonly string[] = ['\0vite/', '\0rolldown/'];

/** A canonical custom-element tag (the light-root scope record in a style key). */
export const STYLE_SCOPE_TAG: RegExp = /^[a-z][a-z0-9._-]*$/u;

/**
 * Report compiled-runtime support modules separately for investigation.
 */
export const EXECUTOR_SUPPORT_RELATIVE_MODULES = [
  'src/internal/compiled/runtime/parts.ts',
  'src/internal/compiled/runtime/blocks.ts',
  'src/internal/compiled/runtime/props.ts',
  'src/internal/compiled/runtime/revive.ts',
  'src/internal/compiled/runtime/error-boundary.ts',
  'src/internal/compiled/runtime/pre-upgrade-capture.ts',
  'src/internal/compiled/runtime/hydrate-recovery.ts',
  'src/internal/compiled/runtime/blocks-seam.ts',
] as const;

/**
 * Report browser loads of server serialization modules for investigation.
 * Report-only: these modules never affect a verdict.
 */
export const SERVER_PRIVATE_RELATIVE_MODULES = [
  'src/internal/compiled/serializer/serialize-program.ts',
  'src/internal/compiled/server/index.ts',
  'src/internal/compiled/server/shared.ts',
] as const;

/**
 * Report the class-authoring surface as M10 partition evidence.
 */
export const AUTHORING_RELATIVE_MODULES = [
  'src/index.ts',
  'src/client-only.ts',
  'src/no-blocks.ts',
  'src/base.ts',
  'src/open-element.ts',
  'src/open-element-implementation.ts',
] as const;

/**
 * Report only the shared runtime modules observed in generated leaf code.
 * These imports do not affect the verdict.
 */
export const LEAF_SURFACE_RELATIVE_MODULES = [
  'src/internal/compiled/runtime.ts',
  'src/internal/compiled/runtime/recipe.ts',
  'src/internal/compiled/runtime/values.ts',
  'src/internal/compiled/runtime/bindings.ts',
  'src/internal/compiled/runtime/markers.ts',
  'src/internal/compiled/runtime/claim-invariants.ts',
  'src/internal/compiled/runtime/claim-markers.ts',
  'src/internal/compiled/runtime/lineage.ts',
  'src/internal/compiled/runtime/observability.ts',
  'src/internal/compiled/runtime/static-sibling-ranges.ts',
  'src/internal/compiled/runtime/list-key.ts',
  'src/internal/compiled/lifetime-scope.ts',
] as const;

/** The generated-element emitter surface: every module under this prefix is leaf surface. */
export const GENERATED_ELEMENT_RELATIVE_PREFIX = 'src/internal/compiled/generated-element/';

/** Report-only classification of one loaded module. */
export type BrowserEntryGraphModuleCategory =
  | 'executorSupport'
  | 'serverPrivate'
  | 'authoring'
  | 'leafSurface';

/** One emitted module's rendered contribution inside a chunk. */
export interface BrowserEntryGraphModule {
  /** Normalized module id (workspace-relative, `node_modules/<pkg>/…`, or a virtual id). */
  id: string;
  /** Bytes this module contributed to the chunk (0 = parsed, fully tree-shaken). */
  renderedLength: number;
}

/** One emitted client chunk, as the browser downloads it. */
export interface BrowserEntryGraphChunk {
  /** The emitted file name, clientOutDir-relative (e.g. `islands/client.js`). */
  file: string;
  isEntry: boolean;
  isDynamicEntry: boolean;
  facadeModuleId: string | null;
  /** Static chunk imports (file names). */
  imports: string[];
  /** Dynamic `import()` chunk edges (file names). */
  dynamicImports: string[];
  /** Implicitly loaded chunk edges (file names), when the bundler reports them. */
  implicitlyLoadedBefore: string[];
  modules: BrowserEntryGraphModule[];
}

/** One island's identity → module → chunk attribution. */
export interface BrowserEntryGraphIsland {
  tag: string;
  /** The declared module specifier the build's identity pass resolved. */
  specifier: string;
  /** The resolved module id, normalized; the asset manifest joins on the same id. */
  moduleId: string;
  strategy: string;
  /** The emitted chunk file carrying the island module. */
  chunkFile: string;
  /** The separately emitted activation façade selected through the HTML catalogue. */
  activationChunkFile?: string;
}

/** Per-category report lists (report-only; never gate). */
export interface BrowserEntryGraphDiagnostics {
  executorSupport: string[];
  serverPrivate: string[];
  authoring: string[];
  leafSurface: string[];
}

/** One loaded Hono module with its chunk and island attribution. */
export interface BrowserEntryGraphViolation {
  moduleId: string;
  chunkFile: string;
  /** Tags whose chunk load closure contains this module's chunk (empty = entry-level). */
  islands: string[];
}

/** The app (build root) facts the artifact was produced from. */
export interface BrowserEntryGraphApp {
  /** Workspace-relative app root (e.g. `www`), never an absolute path. */
  root: string;
  /** Client outDir relative to the app root (e.g. `dist/client`). */
  outDir: string;
  /** The app's public base (the client build uses `<base>client/`). */
  base: string;
}

/** The element package identity used for report-only module classification. */
export interface BrowserEntryGraphElement {
  /** Normalized resolved `@openelement/element` package root. */
  packageRoot: string;
  version: string;
}

/** The client entry chunk and its module. */
export interface BrowserEntryGraphEntry {
  moduleId: string;
  chunkFile: string;
}

/** Producer metadata (no timestamps: determinism is an acceptance criterion). */
export interface BrowserEntryGraphProducer {
  package: string;
  version: string;
}

/** The emitted-graph facts before diagnostics are derived. */
export interface BrowserEntryGraphCore {
  schemaVersion: typeof BROWSER_ENTRY_GRAPH_SCHEMA_VERSION;
  kind: typeof BROWSER_ENTRY_GRAPH_KIND;
  status: 'complete';
  producer: BrowserEntryGraphProducer;
  app: BrowserEntryGraphApp;
  element: BrowserEntryGraphElement;
  entry: BrowserEntryGraphEntry;
  islands: BrowserEntryGraphIsland[];
  chunks: BrowserEntryGraphChunk[];
  /** Every module the build's `moduleParsed` hook observed (pre-tree-shake). */
  parsedModuleIds: string[];
}

export interface BrowserEntryGraphArtifact extends BrowserEntryGraphCore {
  /** The writer's diagnostics, cross-checked against the emitted graph. */
  diagnostics: BrowserEntryGraphDiagnostics;
}

/**
 * A capture that could not be completed. Still emitted (report-only) so the
 * checker can say UNPROVEN instead of the build pretending it has evidence.
 * `reason`/`diagnostics` are stable internal codes — never paths, never
 * messages from the bundler (they can carry machine paths).
 */
export interface BrowserEntryGraphIncompleteArtifact {
  schemaVersion: typeof BROWSER_ENTRY_GRAPH_SCHEMA_VERSION;
  kind: typeof BROWSER_ENTRY_GRAPH_KIND;
  status: 'incomplete';
  reason: string;
  diagnostics: string[];
}

/** What the checker/evaluator concludes about one artifact. */
export type BrowserEntryGraphVerdict = 'MET' | 'VIOLATED' | 'UNPROVEN';

/** The evaluator's verdict plus everything the evidence record needs. */
export interface BrowserEntryGraphEvaluation {
  verdict: BrowserEntryGraphVerdict;
  /** Stable machine code for UNPROVEN; null otherwise. */
  reason: string | null;
  /** Human sentence naming only normalized ids; null when not applicable. */
  detail: string | null;
  /** Loaded Hono modules. A non-empty list makes the artifact VIOLATED. */
  honoViolations: BrowserEntryGraphViolation[];
  /** Report-only: Hono modules parsed without reaching the emitted browser code. */
  parsedOnlyHonoResidues: string[];
  diagnostics: BrowserEntryGraphDiagnostics;
  loadedModuleCount: number;
  chunkCount: number;
  islandCount: number;
}

/** A stable code for one UNPROVEN cause (used by the CLI and the tests). */
export type BrowserEntryGraphUnprovenReason =
  | 'artifact-missing'
  | 'artifact-not-json'
  | 'artifact-not-an-object'
  | 'unsupported-schema-version'
  | 'foreign-kind'
  | 'artifact-incomplete'
  | 'malformed-artifact'
  | 'entry-chunk-missing'
  | 'entry-chunk-ambiguous'
  | 'entry-facade-mismatch'
  | 'entry-not-parsed'
  | 'chunk-facade-not-parsed'
  | 'chunk-reference-dangling'
  | 'chunk-unreachable'
  | 'module-chunk-ambiguous'
  | 'island-attribution-unsure'
  | 'diagnostics-summary-mismatch';

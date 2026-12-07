// Module split (ADR-0189): this module owns the ARTIFACT's frozen vocabulary — the schema constants, the historical module-classification tables (the executor-entry table itself is RETIRED empty, RK-01) and the artifact/evaluation types. Writer and checker both read this one vocabulary; the boundary is that it declares facts and shapes only, never an algorithm.
/**
 * browser-entry-graph-artifact — artifact vocabulary: schema constants, the
 * retired executor-entry table (empty since audit RK-01), the report-only
 * classification tables and the artifact types.
 *
 * Extracted from `browser-entry-graph-artifact.ts` (1424 lines) by the
 * Alpha18 size pass: the artifact/assertion contract is unchanged, only its
 * module boundary moved. See that entry module for the full contract.
 */
/** The artifact schema version this module reads and writes. */
export const BROWSER_ENTRY_GRAPH_SCHEMA_VERSION = 1;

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
 * RETIRED (2026-12-08, audit RK-01, P0): the P1 executor-entry predicate.
 *
 * This table used to name the generic Part Program executor's **entry**
 * modules, element-package relative, in the reviewed order: the call-surface
 * modules a production browser entry would have to load to execute a Part
 * Program in the browser. They were matched by exact identity only — a
 * same-named module outside the resolved element package root was never an
 * executor entry.
 *
 * The generic executor no longer exists. Alpha17 deleted the whole lane
 * (`681b5e3ce` "Retire the generic Part Program executor"; the class-lane
 * halves `facade-host.ts` / `runtime/kernel.ts` went earlier with the class
 * lane). The four remaining ids (`runtime-program.ts`, `runtime/fresh-dom.ts`,
 * `runtime/hydrate.ts`, `runtime/program-kernel.ts`) name deleted source files,
 * so no artifact could ever match one: the predicate's `MET` was vacuous — it
 * pinned a claim the tree can no longer fail, while a forged artifact could
 * still turn it `VIOLATED`. That is the finding this retirement closes.
 *
 * The table is therefore **empty**, not silently re-pointed: there is no
 * surviving denylist module to replace it with, and inventing entries would
 * restore the same lie. The artifact schema is unchanged (`schemaVersion: 1`)
 * so both sides of the retirement keep one shape; the evaluator's drift guards
 * refuse an artifact written against the old table (`gate-list-drift`,
 * `UNPROVEN`), so a pre-retirement artifact is never read as `MET`. What still
 * gates is what is still live and observable: the structural integrity chain
 * in the evaluator plus the Hono-absence predicate owned by the entry module.
 *
 * Re-adding an entry requires the same reviewed change as before, and the entry
 * must name a module that exists in the audited element package: the router
 * suite's liveness canary (`browser-entry-graph.test.ts`) fails for any table
 * entry the element tree cannot resolve, and the digest below is pinned to the
 * retirement table so a checker from another revision refuses to judge.
 */
export const EXECUTOR_ENTRY_RELATIVE_MODULES = [] as const;

/**
 * Report executor support modules separately (report-only: the executor-entry
 * predicate retired empty in RK-01, so no category can affect the verdict).
 */
export const EXECUTOR_SUPPORT_RELATIVE_MODULES = [
  'src/internal/compiled/runtime/parts.ts',
  'src/internal/compiled/runtime/blocks.ts',
  'src/internal/compiled/runtime/props.ts',
  'src/internal/compiled/runtime/revive.ts',
  'src/internal/compiled/runtime/error-boundary.ts',
  'src/internal/compiled/runtime/pre-upgrade-events.ts',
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
 * Report-only: the class-authoring surface. Class-island migration is M10
 * partition evidence (public API + browser runtime), separate from P1's
 * executor-unreachability wording; in practice loading it implies an executor
 * entry, which the report records as the relationship.
 */
export const AUTHORING_RELATIVE_MODULES = [
  'src/index.ts',
  'src/client-only.ts',
  'src/no-blocks.ts',
  'src/base.ts',
  'src/public-surface.ts',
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

/**
 * One loaded executor-entry module with its chunk and island attribution. The
 * executor-entry predicate retired empty (RK-01, 2026-12-08), so no artifact
 * written at/after the retirement can carry one; the type stays because the
 * stored schema (and the pre-retirement artifacts the drift guard refuses)
 * still spell the field.
 */
export interface BrowserEntryGraphViolation {
  moduleId: string;
  chunkFile: string;
  /** Tags whose chunk load closure contains this module's chunk (empty = entry-level). */
  islands: string[];
}

/**
 * The artifact's own summary of the predicate. The checker RECOMPUTES this
 * from `chunks`/`parsedModuleIds` and only compares the declared copy for
 * self-consistency; it never trusts it.
 *
 * The executor-entry sections are RETIRED (RK-01, 2026-12-08): the table names
 * no modules, so `loadedViolations` and `parsedOnlyExecutorResidues` are always
 * empty. They stay in the shape for schema compatibility and are still
 * recomputed and compared, so a writer/checker disagreement is caught rather
 * than trusted.
 */
export interface BrowserEntryGraphPredicate {
  gateListDigest: string;
  /**
   * The executor-entry table for this artifact's element package root: empty in
   * every artifact written at/after the retirement. A pre-retirement artifact
   * (four deleted ids) is refused by the evaluator as `gate-list-drift`,
   * `UNPROVEN`, never read as `MET`.
   */
  executorEntry: string[];
  /** Always empty since the predicate retired (recomputed, never trusted). */
  loadedViolations: BrowserEntryGraphViolation[];
  /** Always empty since the predicate retired (recomputed, never trusted). */
  parsedOnlyExecutorResidues: string[];
  diagnostics: BrowserEntryGraphDiagnostics;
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

/** The element package identity the gate ids are anchored on. */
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

/** Every field of a COMPLETE artifact except its predicate summary. */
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

/** A COMPLETE artifact: the emitted-graph facts plus their predicate summary. */
export interface BrowserEntryGraphArtifact extends BrowserEntryGraphCore {
  predicate: BrowserEntryGraphPredicate;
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
  /** Executor-entry violations: always empty since the predicate retired (RK-01). */
  violations: BrowserEntryGraphViolation[];
  diagnostics: BrowserEntryGraphDiagnostics;
  /** Always empty since the executor-entry predicate retired (RK-01). */
  parsedOnlyExecutorResidues: string[];
  loadedModuleCount: number;
  chunkCount: number;
  islandCount: number;
  gateListDigest: string | null;
}

/** The recomputed report sections, shared by writer and evaluator. */
export interface BrowserEntryGraphSummary {
  /** Always empty since the executor-entry predicate retired (RK-01). */
  loadedViolations: BrowserEntryGraphViolation[];
  /** Always empty since the executor-entry predicate retired (RK-01). */
  parsedOnlyExecutorResidues: string[];
  diagnostics: BrowserEntryGraphDiagnostics;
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
  | 'gate-list-drift'
  | 'predicate-summary-mismatch';

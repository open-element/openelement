/**
 * Resolver-driven static module reachability (S-C1.4, #1609).
 *
 * The client build's graph contains the islands and only the islands, so a
 * Page, Layout or component that the server renders alone is not in it — and
 * neither is the authored `.css` edge it declares. The build host already knows
 * which ROUTE/PAGE/LAYOUT sources the server renders; what it could not do was
 * follow their module edges, because the app is free to reach a component
 * through any specifier form the bundler understands: a relative path, a
 * `package.json` `imports` subpath (`#site-ui/open-artifact-panel.tsx`), a
 * configured alias, or a package export path.
 *
 * This walk asks the BUNDLER for every answer. Specifiers come from the
 * compiler's own module analysis (`analyzeModuleSemantics.moduleSpecifiers`),
 * resolution comes from the live plugin context (`this.resolve`, with the
 * importing module as the importer so alias, `imports` and export conditions
 * apply exactly as they do for a real import), and both are deduplicated by
 * RESOLVED module identity — never by specifier text, which is not an identity.
 *
 * The walk does not execute anything, does not import anything, and does not
 * write anything: a caller may admit the returned modules for their admission
 * facts alone.
 *
 * Deliberate boundaries, reported rather than glossed over:
 *
 * - a `.css` specifier is not followed here: that edge is the compiler's to
 *   register (`registerStyleEdges`), and following it would be a second
 *   dependency model;
 * - `external` resolutions (the resolver's own verdict) are skipped;
 * - virtual ids (`\0…`, browser/worker builtins, `data:`/`http:` specifiers)
 *   have no file to read and are skipped;
 * - DYNAMIC imports are not static edges: they are not part of the static
 *   reachability contract, and a dynamic-only dependency is exactly the case
 *   the SSR half must diagnose instead of guessing;
 * - non-source files (JSON, assets) are skipped;
 * - the walk is bounded by `maxModules` so a pathological graph fails loudly
 *   instead of crawling without limit.
 */

import { readFile } from 'node:fs/promises';
import { createDirectScanSources, type ModuleScanSources } from './scan-module-sources.ts';
import { createLogger } from '@openelement/element/internal/logger';
import { isSourceModulePath } from './source-extensions.ts';

const log = createLogger('module-graph-walk');

/**
 * Stable codes for what the walk could not do. A code here is always paired
 * with a diagnostic on the returned result AND a warning on the build log:
 * the walker's boundaries are reported, never silent (the same contract
 * `truncated` follows).
 */
export const ModuleWalkDiagnosticCode = {
  /**
   * The compiler's module analysis threw for a source the walk had already
   * admitted (a parser that overflows its stack, an analysis invariant). The
   * module's static edges are unknown, so the walk records the file and the
   * cause instead of dropping the edges into an empty specifier list.
   */
  ANALYSIS_FAILED: 'OE_MODULE_WALK_ANALYSIS_FAILED',
  /**
   * A source the walk had already admitted could not be read. Its outgoing
   * edges are unknown, so a graph-derived consumer must treat the walk as
   * incomplete — never as "this module imports nothing".
   */
  SOURCE_UNREADABLE: 'OE_MODULE_WALK_SOURCE_UNREADABLE',
} as const;

/**
 * One reported walk failure: a code, the module it happened on, its cause.
 * The transport shape carries `code` as a string so a pass-scoped boundary
 * constant (each consumer names its own, as the scanners do) rides on the
 * same record; the walk's own emissions always set `file`, and the one
 * graph-level boundary a caller may add (a bound stop) legitimately has no
 * single file.
 */
export interface ModuleWalkDiagnostic {
  readonly code: string;
  readonly file?: string;
  readonly message: string;
}

/** The plugin-context surface the walk needs (a real Vite/Rolldown context). */
export interface ModuleWalkResolver {
  resolve(
    specifier: string,
    importer?: string,
  ): Promise<{ id: string; external?: boolean | 'absolute' | 'relative' } | null>;
}

/** One walk's outcome: the deduplicated module set plus what was not followed. */
export interface ModuleWalkResult {
  /** Resolved module ids, in deterministic (breadth-first, seed-order) order. */
  readonly files: string[];
  /**
   * Per-module static edges and compiler-proven custom-element references,
   * recorded only when the caller opts in (`recordGraph`). Recorded from the
   * SAME source read and the SAME `analyzeModuleSemantics` call the walk
   * already makes — the walk is not repeated and no second scanner exists.
   *
   * `edges` maps a resolved module id to the resolved ids it statically
   * imports (deduplicated, resolution order). A module whose analysis threw
   * contributes no edges (its `diagnostics` entry says so). `referencedTags`
   * maps a resolved module id to `referencedCustomElementTags` — the JSX tags
   * the module consumes, which is what a route-closure consumer intersects
   * with its own tag set; it is the compiler's fact, never a regex re-scan.
   *
   * Absent when `recordGraph` is not set: the default result shape and every
   * existing consumer's bytes are unchanged.
   */
  readonly graph?: ModuleGraphFacts;
  /** Resolution outcomes that were deliberately not followed. */
  readonly skipped: {
    readonly external: number;
    readonly virtual: number;
    readonly nonSource: number;
    readonly unresolved: number;
    readonly dynamic: number;
    /**
     * Sources whose specifier analysis threw: their static edges are NOT in
     * `files`, so the caller can tell an incomplete graph from a complete one
     * (see `diagnostics`).
     */
    readonly analysisFailed: number;
  };
  /**
   * Failures the walk hit and reported instead of swallowing. Empty on a clean
   * walk; every entry also reached the build log as a `[CODE]` warning.
   */
  readonly diagnostics: readonly ModuleWalkDiagnostic[];
  /**
   * Dynamic `import('literal')` specifiers, collected only when the caller
   * opts in (`collectDynamicImports`). A dynamic import is not a static edge
   * and never enters `files` — the record exists so the caller can diagnose
   * what the scan-time reachability contract cannot prove.
   */
  readonly dynamicImports: ReadonlyArray<{ specifier: string; importer: string }>;
  /** True when the walk stopped at `maxModules` (a reported, not silent, stop). */
  readonly truncated: boolean;
}

interface ResolvedModuleEdge {
  readonly specifier: string;
  readonly id: string;
  /** The resolver selected a query-qualified module. */
  readonly hasQuery?: true;
}

/** The opt-in per-module graph facts {@link ModuleWalkResult.graph} carries. */
export interface ModuleGraphFacts {
  readonly edges: ReadonlyMap<string, readonly string[]>;
  readonly referencedTags: ReadonlyMap<string, readonly string[]>;
  /**
   * Per-module `definedCustomElementTags`: the element tags the module
   * REGISTERS (its compiler-proven `customElements.define` facts). Recorded
   * from the same analysis as {@link referencedTags}; a reachability consumer
   * that treats "importing an island module" as registration-capability
   * evidence reads this map instead of re-analyzing the module.
   */
  readonly definedTags: ReadonlyMap<string, readonly string[]>;
  /**
   * Static specifiers the walk could not resolve, with the importing module
   * (resolution throw or a `null` answer). A `null` is NOT proof of an external
   * dependency: an external module is the resolver's explicit `external` verdict
   * and stays out of this list. A graph-derived consumer must treat an entry
   * here as an unknown edge — the module behind it may carry references.
   */
  readonly unresolvedEdges: ReadonlyArray<{
    readonly importer: string;
    readonly specifier: string;
  }>;
  /**
   * Per-importer specifier → RESOLVED module id pairs, in resolution order and
   * deduplicated by (specifier, id). `edges` deliberately keeps only identities;
   * a consumer that must answer "which module does THIS authored specifier
   * resolve to" (the cross-module recipe resolver, ADR-0185 D-1) needs the
   * specifier binding, and re-resolving outside the walk would be a second
   * resolution source. Empty when the walk recorded no graph facts.
   */
  readonly resolvedEdges: ReadonlyMap<string, readonly ResolvedModuleEdge[]>;
}

const DEFAULT_MAX_MODULES = 4000;

/**
 * Walk the static module graph from `seeds`, resolving every specifier through
 * the bundler and deduplicating by resolved identity.
 */
export async function walkModuleGraph(
  resolver: ModuleWalkResolver,
  seeds: Iterable<string>,
  options: {
    maxModules?: number;
    sources?: ModuleScanSources;
    collectDynamicImports?: boolean;
    /**
     * Record {@link ModuleGraphFacts} from the walk's own per-module source
     * read and semantic analysis. Off by default: the extra maps are only
     * built when a caller needs route/module closure facts, and the default
     * result shape stays byte-for-byte the pre-extension one.
     */
    recordGraph?: boolean;
  } = {},
): Promise<ModuleWalkResult> {
  // A caller that owns the build's compiler project passes its scan sources; a
  // direct walk (unit harness, CLI pre-flight) gets an explicit project of its
  // own. There is deliberately NO module-level analyzer here (DUP-01).
  const analyze =
    options.sources?.analyzeRouterModule ?? createDirectScanSources().analyzeRouterModule;
  // DUP-02: when the caller owns a scan pass, every module is read ONCE for the
  // whole pass instead of once per walk. The analyzer above is still the
  // project's frozen-fact cache (one owner, DUP-01); the pass only shares the
  // bytes. A walk without pass sources keeps the direct read.
  const readThroughPass = options.sources?.readSource;
  const maxModules = Math.floor(options.maxModules ?? DEFAULT_MAX_MODULES);
  // Set iteration visits additions in insertion order, so the deduplicated
  // result doubles as the breadth-first queue.
  const files = new Set<string>();
  const edges = options.recordGraph === true ? new Map<string, string[]>() : undefined;
  const referencedTags = options.recordGraph === true ? new Map<string, string[]>() : undefined;
  const definedTags = options.recordGraph === true ? new Map<string, string[]>() : undefined;
  const resolvedEdges =
    options.recordGraph === true ? new Map<string, ResolvedModuleEdge[]>() : undefined;
  const unresolvedEdges =
    options.recordGraph === true
      ? ([] as Array<{ importer: string; specifier: string }>)
      : undefined;
  const skipped = {
    external: 0,
    virtual: 0,
    nonSource: 0,
    unresolved: 0,
    dynamic: 0,
    analysisFailed: 0,
  };
  const diagnostics: ModuleWalkDiagnostic[] = [];
  const dynamicImports: Array<{ specifier: string; importer: string }> = [];
  let truncated = false;

  const enqueueAndCheckLimit = (id: string): boolean => {
    if (files.size < maxModules) files.add(id);
    truncated = !(files.size < maxModules);
    return truncated;
  };
  for (const seed of seeds) {
    if (enqueueAndCheckLimit(seed)) break;
  }

  for (const file of files) {
    if (truncated) break;
    if (!isSourceModulePath(file)) continue;
    let source: string;
    try {
      if (readThroughPass === undefined) {
        source = await readFile(file, 'utf8');
      } else {
        const memoized = await readThroughPass(file);
        if (memoized === undefined) {
          throw new Error('the file does not exist or is not a readable file');
        }
        source = memoized;
      }
    } catch (error) {
      // A source the resolver admitted but this walk could not read leaves its
      // edges unknown. Reported (never a silent hole): a graph-derived consumer
      // that treats the walk as complete would under-approximate its closure.
      const message = error instanceof Error ? error.message : String(error);
      diagnostics.push({ code: ModuleWalkDiagnosticCode.SOURCE_UNREADABLE, file, message });
      log.warn(
        `[${ModuleWalkDiagnosticCode.SOURCE_UNREADABLE}] ${file}: the module could not be read ` +
          `(${message}); its static edges are not part of the walk. Reported, never silent.`,
      );
      continue;
    }
    let facts: ReturnType<ModuleScanSources['analyzeRouterModule']> | undefined;
    try {
      facts = analyze(source, file);
    } catch (failure) {
      skipped.analysisFailed += 1;
      const message = failure instanceof Error ? failure.message : String(failure);
      diagnostics.push({ code: ModuleWalkDiagnosticCode.ANALYSIS_FAILED, file, message });
      log.warn(
        `[${ModuleWalkDiagnosticCode.ANALYSIS_FAILED}] ${file}: the module analysis failed ` +
          `(${message}); this module's static edges are not part of the walk. Reported, never ` +
          'silent: a graph hole here is exactly what the graph-derived style and admission ' +
          'passes must not read as "no edges".',
      );
    }
    if (options.collectDynamicImports === true) {
      for (const specifier of facts?.dynamicImportSpecifiers ?? []) {
        dynamicImports.push({ specifier, importer: file });
      }
    }
    referencedTags?.set(file, [...(facts?.referencedCustomElementTags ?? [])]);
    definedTags?.set(file, [...(facts?.definedCustomElementTags ?? [])]);
    const edgeTargets: string[] | undefined = edges === undefined ? undefined : [];
    const specifierTargets: ResolvedModuleEdge[] | undefined =
      resolvedEdges === undefined ? undefined : [];
    const resolutions = await Promise.all(
      (facts?.moduleSpecifiers ?? []).map(async (specifier) => {
        try {
          return {
            specifier,
            resolved: await resolver.resolve(specifier, file),
          };
        } catch {
          return { specifier, resolved: null };
        }
      }),
    );
    for (const { specifier, resolved } of resolutions) {
      if (resolved === null) {
        skipped.unresolved += 1;
        unresolvedEdges?.push({ importer: file, specifier });
        continue;
      }
      if (resolved.external) {
        skipped.external += 1;
        continue;
      }
      const id = resolved.id.split('?', 1)[0]!;
      if (id.startsWith('\0') || /^(data|https?):/.test(id) || id.startsWith('virtual:')) {
        skipped.virtual += 1;
        continue;
      }
      if (!isSourceModulePath(id)) {
        // `.css` lands here too: the compiler's style-edge registration owns
        // that edge, not this walk.
        skipped.nonSource += 1;
        continue;
      }
      edgeTargets?.push(id);
      specifierTargets?.push({
        specifier,
        id,
        ...(resolved.id === id ? {} : { hasQuery: true }),
      });
      if (enqueueAndCheckLimit(id)) break;
    }
    if (edges !== undefined && edgeTargets !== undefined) {
      // Deduplicate the edge list without changing resolution order.
      edges.set(file, [...new Set(edgeTargets)]);
    }
    if (resolvedEdges !== undefined && specifierTargets !== undefined) {
      // Deduplicate by (specifier, id) without changing resolution order: two
      // spellings of one target stay two pairs (a resolver keyed by the authored
      // specifier must answer both), while a repeated specifier collapses.
      const seen = new Set<string>();
      resolvedEdges.set(
        file,
        specifierTargets.filter((pair) => {
          const key = `${pair.specifier}\u0000${pair.id}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        }),
      );
    }
  }

  return {
    files: [...files],
    ...(options.recordGraph === true
      ? {
          graph: {
            edges: edges!,
            referencedTags: referencedTags!,
            definedTags: definedTags!,
            unresolvedEdges: unresolvedEdges!,
            resolvedEdges: resolvedEdges!,
          },
        }
      : {}),
    skipped,
    dynamicImports,
    truncated,
    diagnostics,
  };
}

// Module split (ADR-0189): this module owns the artifact's SHAPE ADMISSION — the structural parser that turns an unknown JSON value into a normalized artifact or the first stable UNPROVEN reason. Every rejection is fail-closed: the checker never judges a document it could not fully understand; the boundary is that it admits shapes and does not compute the predicate.
/**
 * browser-entry-graph-artifact — artifact shape admission.
 *
 * Extracted from `browser-entry-graph-artifact.ts` (1424 lines) by the
 * Alpha18 size pass: the artifact/assertion contract is unchanged, only its
 * module boundary moved. See that entry module for the full contract.
 */
import {
  BROWSER_ENTRY_GRAPH_KIND,
  BROWSER_ENTRY_GRAPH_SCHEMA_VERSION,
  type BrowserEntryGraphArtifact,
  type BrowserEntryGraphEvaluation,
  type BrowserEntryGraphIsland,
  type BrowserEntryGraphModule,
  type BrowserEntryGraphUnprovenReason,
  type BrowserEntryGraphViolation,
} from './browser-entry-graph-artifact-schema.ts';
import { compareStrings, sortedUnique } from './browser-entry-graph-artifact-summary.ts';
import {
  isBrowserEntryGraphAppRoot,
  isNormalizedBrowserEntryGraphModuleId,
  isNormalizedBrowserEntryGraphRelativePath,
} from './browser-entry-graph-artifact-identity.ts';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function isNormalizedIdArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((entry) => isNormalizedBrowserEntryGraphModuleId(entry))
  );
}

function isNormalizedPathArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((entry) => isNormalizedBrowserEntryGraphRelativePath(entry))
  );
}

export function unproven(
  reason: BrowserEntryGraphUnprovenReason,
  detail: string,
): BrowserEntryGraphEvaluation {
  return {
    verdict: 'UNPROVEN',
    reason,
    detail,
    violations: [],
    diagnostics: { executorSupport: [], serverPrivate: [], authoring: [], leafSurface: [] },
    parsedOnlyExecutorResidues: [],
    loadedModuleCount: 0,
    chunkCount: 0,
    islandCount: 0,
    gateListDigest: null,
  };
}

/** A bounded human list of normalized ids for a failure detail (never paths). */
export function nameIds(ids: readonly string[], limit = 5): string {
  const head = ids.slice(0, limit).join(', ');
  return ids.length > limit ? `${head}, … (${ids.length} total)` : head;
}

export interface ParsedChunk {
  file: string;
  isEntry: boolean;
  isDynamicEntry: boolean;
  facadeModuleId: string | null;
  imports: string[];
  dynamicImports: string[];
  implicitlyLoadedBefore: string[];
  modules: BrowserEntryGraphModule[];
}

/**
 * Shape validation. Produces the normalized artifact or the first stable
 * UNPROVEN reason. Every rejection is fail-closed: the checker must not judge
 * a document it could not fully understand.
 */
export function parseArtifact(
  value: unknown,
):
  | { ok: true; artifact: BrowserEntryGraphArtifact }
  | { ok: false; evaluation: BrowserEntryGraphEvaluation } {
  const malformed = (detail: string) => ({
    ok: false as const,
    evaluation: unproven('malformed-artifact', detail),
  });

  if (!isRecord(value)) {
    return {
      ok: false,
      evaluation: unproven('artifact-not-an-object', 'the artifact is not a JSON object'),
    };
  }
  if (value.schemaVersion !== BROWSER_ENTRY_GRAPH_SCHEMA_VERSION) {
    return {
      ok: false,
      evaluation: unproven(
        'unsupported-schema-version',
        `unsupported schemaVersion (expected ${BROWSER_ENTRY_GRAPH_SCHEMA_VERSION})`,
      ),
    };
  }
  if (value.kind !== BROWSER_ENTRY_GRAPH_KIND) {
    return {
      ok: false,
      evaluation: unproven('foreign-kind', `expected kind "${BROWSER_ENTRY_GRAPH_KIND}"`),
    };
  }
  const status = value.status;
  if (status === 'incomplete') {
    const rawReason = value.reason;
    const reason =
      typeof rawReason === 'string' && /^[A-Za-z0-9._:-]{1,120}$/u.test(rawReason)
        ? rawReason
        : 'unknown-incomplete-reason';
    return {
      ok: false,
      evaluation: unproven(
        'artifact-incomplete',
        `the writer reported an incomplete capture (${reason})`,
      ),
    };
  }
  if (status !== 'complete') return malformed('status must be "complete"');

  const producer = value.producer;
  if (
    !isRecord(producer) ||
    !isNonEmptyString(producer.package) ||
    !isNonEmptyString(producer.version)
  ) {
    return malformed('producer must name a package and a version');
  }
  const app = value.app;
  if (
    !isRecord(app) ||
    !isBrowserEntryGraphAppRoot(app.root) ||
    !isNormalizedBrowserEntryGraphRelativePath(app.outDir) ||
    typeof app.base !== 'string'
  ) {
    return malformed('app must carry a normalized root/outDir and a base string');
  }
  const element = value.element;
  if (
    !isRecord(element) ||
    !isNormalizedBrowserEntryGraphRelativePath(element.packageRoot) ||
    !isNonEmptyString(element.version)
  ) {
    return malformed('element must carry a normalized packageRoot and a version');
  }
  const entry = value.entry;
  if (
    !isRecord(entry) ||
    !isNormalizedBrowserEntryGraphModuleId(entry.moduleId) ||
    !isNormalizedBrowserEntryGraphRelativePath(entry.chunkFile)
  ) {
    return malformed('entry must carry a normalized moduleId and chunkFile');
  }

  const rawIslands = value.islands;
  if (!Array.isArray(rawIslands)) return malformed('islands must be an array');
  const islands: BrowserEntryGraphIsland[] = [];
  const islandTags = new Set<string>();
  for (const item of rawIslands) {
    if (
      !isRecord(item) ||
      !isNonEmptyString(item.tag) ||
      !isNonEmptyString(item.specifier) ||
      !isNormalizedBrowserEntryGraphModuleId(item.moduleId) ||
      !isNonEmptyString(item.strategy) ||
      !isNormalizedBrowserEntryGraphRelativePath(item.chunkFile) ||
      (item.activationChunkFile !== undefined &&
        !isNormalizedBrowserEntryGraphRelativePath(item.activationChunkFile))
    ) {
      return malformed('every island needs tag/specifier/moduleId/strategy/chunkFile strings');
    }
    if (islandTags.has(item.tag)) return malformed(`island tag "${item.tag}" is declared twice`);
    islandTags.add(item.tag);
    islands.push({
      tag: item.tag,
      specifier: item.specifier,
      moduleId: item.moduleId,
      strategy: item.strategy,
      chunkFile: item.chunkFile,
      ...(item.activationChunkFile === undefined
        ? {}
        : { activationChunkFile: item.activationChunkFile }),
    });
  }
  islands.sort(
    (left, right) =>
      compareStrings(left.tag, right.tag) || compareStrings(left.specifier, right.specifier),
  );

  const rawChunks = value.chunks;
  if (!Array.isArray(rawChunks) || rawChunks.length === 0) {
    return malformed('chunks must be a non-empty array');
  }
  const chunks: ParsedChunk[] = [];
  const chunkFiles = new Set<string>();
  for (const item of rawChunks) {
    if (
      !isRecord(item) ||
      !isNormalizedBrowserEntryGraphRelativePath(item.file) ||
      typeof item.isEntry !== 'boolean' ||
      typeof item.isDynamicEntry !== 'boolean' ||
      (item.facadeModuleId !== null &&
        !isNormalizedBrowserEntryGraphModuleId(item.facadeModuleId)) ||
      !isNormalizedPathArray(item.imports) ||
      !isNormalizedPathArray(item.dynamicImports) ||
      !isNormalizedPathArray(item.implicitlyLoadedBefore) ||
      !Array.isArray(item.modules)
    ) {
      return malformed(
        'every chunk needs file/isEntry/isDynamicEntry/facadeModuleId/edges/modules',
      );
    }
    if (chunkFiles.has(item.file)) return malformed(`chunk file "${item.file}" is emitted twice`);
    chunkFiles.add(item.file);
    const modules: BrowserEntryGraphModule[] = [];
    const moduleIds = new Set<string>();
    for (const moduleRecord of item.modules) {
      if (
        !isRecord(moduleRecord) ||
        !isNormalizedBrowserEntryGraphModuleId(moduleRecord.id) ||
        typeof moduleRecord.renderedLength !== 'number' ||
        !Number.isInteger(moduleRecord.renderedLength) ||
        moduleRecord.renderedLength < 0
      ) {
        return malformed(
          'every module needs a normalized id and a non-negative integer renderedLength',
        );
      }
      if (moduleIds.has(moduleRecord.id)) {
        return malformed(`module "${moduleRecord.id}" is listed twice in chunk "${item.file}"`);
      }
      moduleIds.add(moduleRecord.id);
      modules.push({ id: moduleRecord.id, renderedLength: moduleRecord.renderedLength });
    }
    chunks.push({
      file: item.file,
      isEntry: item.isEntry,
      isDynamicEntry: item.isDynamicEntry,
      facadeModuleId: item.facadeModuleId as string | null,
      imports: sortedUnique(item.imports),
      dynamicImports: sortedUnique(item.dynamicImports),
      implicitlyLoadedBefore: sortedUnique(item.implicitlyLoadedBefore),
      modules,
    });
  }
  chunks.sort((left, right) => compareStrings(left.file, right.file));

  if (!isNormalizedIdArray(value.parsedModuleIds)) {
    return malformed('parsedModuleIds must be an array of normalized module ids');
  }
  const parsedModuleIds = sortedUnique(value.parsedModuleIds);

  // The executor-entry predicate RETIRED empty (audit RK-01, 2026-12-08). The
  // stored shape is still admitted — one schema for both sides of the
  // retirement — and the evaluator refuses a pre-retirement table/digest as
  // `gate-list-drift`, never as MET.
  const predicate = value.predicate;
  if (!isRecord(predicate) || typeof predicate.gateListDigest !== 'string') {
    return malformed('predicate must carry gateListDigest');
  }
  if (
    !Array.isArray(predicate.executorEntry) ||
    !predicate.executorEntry.every(isNormalizedBrowserEntryGraphModuleId)
  ) {
    return malformed('predicate.executorEntry must be an array of normalized module ids');
  }
  if (!Array.isArray(predicate.loadedViolations)) {
    return malformed('predicate.loadedViolations must be an array');
  }
  const loadedViolations: BrowserEntryGraphViolation[] = [];
  for (const violation of predicate.loadedViolations) {
    if (
      !isRecord(violation) ||
      !isNormalizedBrowserEntryGraphModuleId(violation.moduleId) ||
      !isNormalizedBrowserEntryGraphRelativePath(violation.chunkFile) ||
      !Array.isArray(violation.islands) ||
      !violation.islands.every(isNonEmptyString)
    ) {
      return malformed('predicate.loadedViolations entries need moduleId/chunkFile/islands');
    }
    loadedViolations.push({
      moduleId: violation.moduleId,
      chunkFile: violation.chunkFile,
      islands: sortedUnique(violation.islands),
    });
  }
  loadedViolations.sort(
    (left, right) =>
      compareStrings(left.moduleId, right.moduleId) ||
      compareStrings(left.chunkFile, right.chunkFile),
  );
  if (!isNormalizedIdArray(predicate.parsedOnlyExecutorResidues)) {
    return malformed('predicate.parsedOnlyExecutorResidues must be an array of normalized ids');
  }
  const diagnostics = predicate.diagnostics;
  if (
    !isRecord(diagnostics) ||
    !isNormalizedIdArray(diagnostics.executorSupport) ||
    !isNormalizedIdArray(diagnostics.serverPrivate) ||
    !isNormalizedIdArray(diagnostics.authoring) ||
    !isNormalizedIdArray(diagnostics.leafSurface)
  ) {
    return malformed('predicate.diagnostics must carry four normalized id arrays');
  }

  return {
    ok: true,
    artifact: {
      schemaVersion: BROWSER_ENTRY_GRAPH_SCHEMA_VERSION,
      kind: BROWSER_ENTRY_GRAPH_KIND,
      status: 'complete',
      producer: { package: producer.package, version: producer.version },
      app: { root: app.root, outDir: app.outDir, base: app.base },
      element: { packageRoot: element.packageRoot, version: element.version },
      entry: { moduleId: entry.moduleId, chunkFile: entry.chunkFile },
      islands,
      chunks,
      parsedModuleIds,
      predicate: {
        gateListDigest: predicate.gateListDigest,
        executorEntry: [...predicate.executorEntry],
        loadedViolations,
        parsedOnlyExecutorResidues: sortedUnique(predicate.parsedOnlyExecutorResidues),
        diagnostics: {
          executorSupport: sortedUnique(diagnostics.executorSupport),
          serverPrivate: sortedUnique(diagnostics.serverPrivate),
          authoring: sortedUnique(diagnostics.authoring),
          leafSurface: sortedUnique(diagnostics.leafSurface),
        },
      },
    },
  };
}

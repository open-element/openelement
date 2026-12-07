// Module split (ADR-0189): this module owns the artifact's ASSERTION — evaluating one admitted artifact to MET/VIOLATED/UNPROVEN by recomputing the report summary from the artifact's own chunk/module facts and cross-checking the writer's summary. The executor-entry predicate itself RETIRED empty (RK-01, 2026-12-08); what remains here is the structural integrity chain plus the fail-closed drift guards that refuse pre-retirement artifacts. The boundary is that it is read-only, never throws for bad input and never trusts the declared summary.
/**
 * browser-entry-graph-artifact — the structural evaluator (and the retired
 * executor-entry predicate's fail-closed guards).
 *
 * Extracted from `browser-entry-graph-artifact.ts` (1424 lines) by the
 * Alpha18 size pass: the artifact/assertion contract is unchanged, only its
 * module boundary moved. See that entry module for the full contract.
 */
import { ISLAND_ACTIVATION_PREFIX } from './ssg/document-island-catalogue.ts';
import {
  browserEntryGraphGateListDigest,
  executorEntryModuleIds,
} from './browser-entry-graph-artifact-identity.ts';
import {
  compareStrings,
  deriveBrowserEntryGraphSummary,
  reachableChunkFiles,
  sortedUnique,
} from './browser-entry-graph-artifact-summary.ts';
import { type ParsedChunk, nameIds, unproven } from './browser-entry-graph-artifact-parse.ts';
import type {
  BrowserEntryGraphArtifact,
  BrowserEntryGraphEvaluation,
  BrowserEntryGraphSummary,
} from './browser-entry-graph-artifact-schema.ts';

/** Do two summary objects claim exactly the same thing (after normalization)? */
function summariesEqual(left: BrowserEntryGraphSummary, right: BrowserEntryGraphSummary): boolean {
  const key = (summary: BrowserEntryGraphSummary) =>
    JSON.stringify({
      loadedViolations: summary.loadedViolations,
      parsedOnlyExecutorResidues: [...summary.parsedOnlyExecutorResidues].sort(compareStrings),
      diagnostics: {
        executorSupport: [...summary.diagnostics.executorSupport].sort(compareStrings),
        serverPrivate: [...summary.diagnostics.serverPrivate].sort(compareStrings),
        authoring: [...summary.diagnostics.authoring].sort(compareStrings),
        leafSurface: [...summary.diagnostics.leafSurface].sort(compareStrings),
      },
    });
  return key(left) === key(right);
}

/**
 * Evaluate one browser-entry-graph artifact after structural validation.
 *
 * Returns the verdict for **this artifact alone**:
 * `MET` when the artifact's chunk facts are structurally trustworthy and carry
 * the current (retired-empty) executor-entry summary — the executor-entry
 * predicate itself retired on 2026-12-08 (audit RK-01) because the generic
 * executor it named was deleted in Alpha17, so no artifact can carry a
 * VIOLATED executor-entry verdict any more; the entry evaluator adds the live
 * Hono-absence predicate on top of this result;
 * `UNPROVEN` when the artifact cannot carry the claim (missing hook capture,
 * malformed shape, dangling chunk graph, unreachable chunk, ambiguous module
 * identity, a pre-retirement executor-entry table/digest — `gate-list-drift` —
 * or a self-inconsistent summary). Report-only categories never change the
 * verdict.
 *
 * The public entry validates the artifact before either predicate runs.
 */
export function evaluateBrowserEntryGraphArtifact(
  artifact: BrowserEntryGraphArtifact,
): BrowserEntryGraphEvaluation {
  const chunksByFile = new Map<string, ParsedChunk>();
  for (const chunk of artifact.chunks) chunksByFile.set(chunk.file, chunk);

  const entryChunk = chunksByFile.get(artifact.entry.chunkFile);
  if (entryChunk === undefined) {
    return unproven(
      'entry-chunk-missing',
      `the entry chunk "${artifact.entry.chunkFile}" is not in the emitted chunk list`,
    );
  }
  const activationRoots = new Set(
    artifact.islands.flatMap(({ activationChunkFile }) => activationChunkFile ?? []),
  );
  const entryCandidates = artifact.chunks.filter(
    (chunk) => chunk.isEntry && !activationRoots.has(chunk.file),
  );
  if (entryCandidates.length !== 1) {
    return unproven(
      'entry-chunk-ambiguous',
      `exactly one chunk must be the build entry; found ${entryCandidates.length}`,
    );
  }
  if (entryCandidates[0]!.file !== entryChunk.file) {
    return unproven(
      'entry-facade-mismatch',
      `entry.chunkFile names "${entryChunk.file}" but the build entry is "${entryCandidates[0]!.file}"`,
    );
  }
  if (!entryChunk.isEntry) {
    return unproven(
      'entry-facade-mismatch',
      `entry chunk "${entryChunk.file}" is not flagged isEntry`,
    );
  }
  if (entryChunk.facadeModuleId !== artifact.entry.moduleId) {
    return unproven(
      'entry-facade-mismatch',
      `entry chunk facade "${entryChunk.facadeModuleId ?? '(none)'}" does not match entry.moduleId "${artifact.entry.moduleId}"`,
    );
  }

  const parsedIds = new Set(artifact.parsedModuleIds);
  if (!parsedIds.has(artifact.entry.moduleId)) {
    return unproven(
      'entry-not-parsed',
      `the entry module "${artifact.entry.moduleId}" is absent from parsedModuleIds — the parse capture is incomplete`,
    );
  }
  const unparsedFacades = artifact.chunks
    .map((chunk) => chunk.facadeModuleId)
    .filter((facade): facade is string => facade !== null && !parsedIds.has(facade));
  if (unparsedFacades.length > 0) {
    return unproven(
      'chunk-facade-not-parsed',
      `chunk facade module(s) absent from parsedModuleIds: ${nameIds(sortedUnique(unparsedFacades))}`,
    );
  }

  // Chunk edges must resolve: a dangling edge means the artifact's chunk list
  // is not the emitted graph, so neither reachability nor the loaded set can
  // be trusted.
  const dangling: string[] = [];
  const resolvedEdge = (from: string, to: string) => {
    if (!chunksByFile.has(to)) dangling.push(`${from} -> ${to}`);
  };
  for (const chunk of artifact.chunks) {
    for (const to of chunk.imports) resolvedEdge(chunk.file, to);
    for (const to of chunk.dynamicImports) resolvedEdge(chunk.file, to);
    for (const to of chunk.implicitlyLoadedBefore) resolvedEdge(chunk.file, to);
  }
  for (const island of artifact.islands) {
    resolvedEdge('island', island.chunkFile);
    if (island.activationChunkFile) resolvedEdge('island activation', island.activationChunkFile);
  }
  if (dangling.length > 0) {
    return unproven(
      'chunk-reference-dangling',
      `chunk reference(s) name a chunk that is not in the artifact: ${nameIds(sortedUnique(dangling))}`,
    );
  }

  const reachable = reachableChunkFiles(chunksByFile, artifact.entry.chunkFile, ...activationRoots);
  const unreachable = artifact.chunks.filter((chunk) => !reachable.has(chunk.file));
  if (unreachable.length > 0) {
    return unproven(
      'chunk-unreachable',
      `emitted chunk(s) are unreachable from the document or its island activation roots: ${nameIds(unreachable.map((chunk) => chunk.file))}`,
    );
  }

  // One module belongs to exactly one chunk. A module id in two chunks is an
  // ambiguous identity — loaded-set membership would depend on iteration
  // order, so the artifact cannot prove either direction.
  const moduleChunks = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const chunk of artifact.chunks) {
    for (const module of chunk.modules) {
      const existing = moduleChunks.get(module.id);
      if (existing !== undefined && existing !== chunk.file) ambiguous.add(module.id);
      else moduleChunks.set(module.id, chunk.file);
    }
  }
  if (ambiguous.size > 0) {
    return unproven(
      'module-chunk-ambiguous',
      `module id(s) appear in more than one chunk: ${nameIds(sortedUnique(ambiguous))}`,
    );
  }

  // Island attribution must be provable: a declared island whose module is not
  // a rendered module of the chunk the artifact attributes means the writer
  // could not resolve the island identity; report incomplete, never pass.
  const unsureIslands: string[] = [];
  for (const island of artifact.islands) {
    const moduleChunk = moduleChunks.get(island.moduleId);
    const rendered = chunksByFile
      .get(island.chunkFile)
      ?.modules.find((module) => module.id === island.moduleId)?.renderedLength;
    const activation = island.activationChunkFile;
    const activationChunk = activation === undefined ? undefined : chunksByFile.get(activation);
    const reachesIsland =
      activation === undefined ||
      (activationChunk?.isEntry &&
        activationChunk.facadeModuleId?.startsWith('\0' + ISLAND_ACTIVATION_PREFIX) &&
        reachableChunkFiles(chunksByFile, activation).has(island.chunkFile));
    if (
      !reachesIsland ||
      moduleChunk === undefined ||
      moduleChunk !== island.chunkFile ||
      (rendered ?? 0) <= 0
    ) {
      unsureIslands.push(`${island.tag} (${island.moduleId})`);
    }
  }
  if (unsureIslands.length > 0) {
    return unproven(
      'island-attribution-unsure',
      `island identity could not be confirmed against the emitted graph: ${nameIds(unsureIslands)}`,
    );
  }

  // The executor-entry table RETIRED empty (audit RK-01, 2026-12-08): the
  // generic executor it named was deleted in Alpha17. The digest and the table
  // check stay as FAIL-CLOSED DRIFT GUARDS, not as a gate: a pre-retirement
  // artifact names four deleted ids, so it is refused here as UNPROVEN and can
  // never be read as MET.
  const gateIds = executorEntryModuleIds(artifact.element.packageRoot);
  const digest = browserEntryGraphGateListDigest();
  if (artifact.predicate.gateListDigest !== digest) {
    return unproven(
      'gate-list-drift',
      `the artifact was written against a different executor-entry table revision (digest mismatch: expected ${digest}); that predicate was retired empty on 2026-12-08`,
    );
  }
  if (
    artifact.predicate.executorEntry.length !== gateIds.length ||
    artifact.predicate.executorEntry.some((id, index) => id !== gateIds[index])
  ) {
    return unproven(
      'gate-list-drift',
      'predicate.executorEntry must be empty: the executor-entry predicate was retired (2026-12-08) and names no modules',
    );
  }

  const summary = deriveBrowserEntryGraphSummary(artifact);
  const declared: BrowserEntryGraphSummary = {
    loadedViolations: artifact.predicate.loadedViolations,
    parsedOnlyExecutorResidues: artifact.predicate.parsedOnlyExecutorResidues,
    diagnostics: artifact.predicate.diagnostics,
  };
  if (!summariesEqual(summary, declared)) {
    return unproven(
      'predicate-summary-mismatch',
      "the writer's predicate summary disagrees with the one recomputed from the artifact's chunk facts",
    );
  }

  const loadedModuleCount = new Set(
    artifact.chunks.flatMap((chunk) =>
      chunk.modules.filter((module) => module.renderedLength > 0).map((module) => module.id),
    ),
  ).size;

  // The retired predicate can no longer produce a loaded violation, so a
  // structurally trustworthy artifact is MET here. The live VIOLATED direction
  // is the Hono-absence predicate, applied by the entry evaluator.
  return {
    verdict: 'MET',
    reason: null,
    detail: null,
    violations: summary.loadedViolations,
    diagnostics: summary.diagnostics,
    parsedOnlyExecutorResidues: summary.parsedOnlyExecutorResidues,
    loadedModuleCount,
    chunkCount: artifact.chunks.length,
    islandCount: artifact.islands.length,
    gateListDigest: digest,
  };
}

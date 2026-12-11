import { ISLAND_ACTIVATION_PREFIX } from './ssg/document-island-catalogue.ts';
import {
  deriveBrowserEntryGraphDiagnostics,
  reachableChunkFiles,
  sortedUnique,
} from './browser-entry-graph-artifact-summary.ts';
import { type ParsedChunk, nameIds, unproven } from './browser-entry-graph-artifact-parse.ts';
import type {
  BrowserEntryGraphArtifact,
  BrowserEntryGraphEvaluation,
  BrowserEntryGraphDiagnostics,
} from './browser-entry-graph-artifact-schema.ts';

/** Compare each diagnostic category after parsing and derivation canonicalize the lists. */
function diagnosticsEqual(
  left: BrowserEntryGraphDiagnostics,
  right: BrowserEntryGraphDiagnostics,
): boolean {
  return (Object.keys(left) as (keyof BrowserEntryGraphDiagnostics)[]).every((category) => {
    const ids = left[category];
    const declaredIds = right[category];
    return ids.length === declaredIds.length && ids.every((id, index) => id === declaredIds[index]);
  });
}

/** Verify an admitted artifact's graph and diagnostics before the Hono check. */
export function evaluateBrowserEntryGraphStructure(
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

  const diagnostics = deriveBrowserEntryGraphDiagnostics(artifact);
  if (!diagnosticsEqual(diagnostics, artifact.diagnostics)) {
    return unproven(
      'diagnostics-summary-mismatch',
      "the writer's diagnostics disagree with the ones recomputed from the artifact's chunk facts",
    );
  }

  const loadedModuleCount = new Set(
    artifact.chunks.flatMap((chunk) =>
      chunk.modules.filter((module) => module.renderedLength > 0).map((module) => module.id),
    ),
  ).size;

  return {
    verdict: 'MET',
    reason: null,
    detail: null,
    honoViolations: [],
    parsedOnlyHonoResidues: [],
    diagnostics,
    loadedModuleCount,
    chunkCount: artifact.chunks.length,
    islandCount: artifact.islands.length,
  };
}

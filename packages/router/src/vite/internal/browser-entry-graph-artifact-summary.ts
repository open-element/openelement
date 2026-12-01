// Module split (ADR-0189): this module owns the artifact's SUMMARY contract — the deterministic recomputation of the three report sections from emitted chunk facts and the deterministic serializer. The writer stores exactly this summary and the checker recomputes exactly this summary, so the two sides cannot drift; the boundary is that it derives from a structurally valid core and never validates one.
/**
 * browser-entry-graph-artifact — summary recomputation and serialization.
 *
 * Extracted from `browser-entry-graph-artifact.ts` (1424 lines) by the
 * Alpha18 size pass: the artifact/assertion contract is unchanged, only its
 * module boundary moved. See that entry module for the full contract.
 */
import {
  executorEntryModuleIds,
  classifyBrowserEntryGraphModule,
} from './browser-entry-graph-artifact-identity.ts';
import type {
  BrowserEntryGraphArtifact,
  BrowserEntryGraphChunk,
  BrowserEntryGraphCore,
  BrowserEntryGraphDiagnostics,
  BrowserEntryGraphIncompleteArtifact,
  BrowserEntryGraphSummary,
  BrowserEntryGraphViolation,
} from './browser-entry-graph-artifact-schema.ts';

/** Sorted chunk names reachable from `start` over all emitted chunk edges. */
export function reachableChunkFiles(
  chunks: readonly BrowserEntryGraphChunk[],
  ...roots: string[]
): Set<string> {
  const byFile = new Map<string, BrowserEntryGraphChunk>();
  for (const chunk of chunks) byFile.set(chunk.file, chunk);
  const reached = new Set<string>();
  const pending = roots;
  while (pending.length > 0) {
    const file = pending.pop()!;
    if (reached.has(file)) continue;
    reached.add(file);
    const chunk = byFile.get(file);
    if (chunk === undefined) continue;
    pending.push(...chunk.imports, ...chunk.dynamicImports, ...chunk.implicitlyLoadedBefore);
  }
  return reached;
}

/** Deterministic sort helpers (the artifact is byte-compared across builds). */
export function sortedUnique(values: Iterable<string>): string[] {
  return [...new Set(values)].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

export function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Recompute the three report sections from a structurally valid core. This is
 * the ONE implementation: the writer stores its result, the evaluator
 * recomputes and compares it, so a drifted summary is caught instead of being
 * trusted.
 */
export function deriveBrowserEntryGraphSummary(
  core: BrowserEntryGraphCore,
): BrowserEntryGraphSummary {
  const reachable = reachableChunkFiles(
    core.chunks,
    core.entry.chunkFile,
    ...core.islands.flatMap(({ activationChunkFile }) => activationChunkFile ?? []),
  );
  const loadedByModule = new Map<string, string>();
  for (const chunk of core.chunks) {
    if (!reachable.has(chunk.file)) continue;
    for (const module of chunk.modules) {
      if (module.renderedLength <= 0) continue;
      loadedByModule.set(module.id, chunk.file);
    }
  }

  const gateIds = new Set(executorEntryModuleIds(core.element.packageRoot));
  const loadedGateIds = [...gateIds].filter((id) => loadedByModule.has(id)).sort(compareStrings);

  const islandClosures = new Map<string, Set<string>>();
  for (const island of core.islands) {
    islandClosures.set(
      island.tag,
      reachableChunkFiles(core.chunks, island.activationChunkFile ?? island.chunkFile),
    );
  }

  const loadedViolations: BrowserEntryGraphViolation[] = loadedGateIds.map((moduleId) => {
    const chunkFile = loadedByModule.get(moduleId)!;
    const islands = core.islands
      .filter((island) => islandClosures.get(island.tag)?.has(chunkFile) === true)
      .map((island) => island.tag)
      .sort(compareStrings);
    return { moduleId, chunkFile, islands };
  });

  const parsed = new Set(core.parsedModuleIds);
  const residueSet = new Set<string>();
  for (const gateId of gateIds) {
    if (parsed.has(gateId) && !loadedByModule.has(gateId)) residueSet.add(gateId);
  }

  const diagnostics: BrowserEntryGraphDiagnostics = {
    executorSupport: [],
    serverPrivate: [],
    authoring: [],
    leafSurface: [],
  };
  for (const moduleId of loadedByModule.keys()) {
    const category = classifyBrowserEntryGraphModule(moduleId, core.element.packageRoot);
    if (category === null || category === 'executorEntry') continue;
    diagnostics[category].push(moduleId);
  }
  return {
    loadedViolations,
    parsedOnlyExecutorResidues: sortedUnique(residueSet),
    diagnostics: {
      executorSupport: sortedUnique(diagnostics.executorSupport),
      serverPrivate: sortedUnique(diagnostics.serverPrivate),
      authoring: sortedUnique(diagnostics.authoring),
      leafSurface: sortedUnique(diagnostics.leafSurface),
    },
  };
}

/** Serialize an artifact deterministically (stable JSON, trailing newline). */
export function serializeBrowserEntryGraphArtifact(
  artifact: BrowserEntryGraphArtifact | BrowserEntryGraphIncompleteArtifact,
): string {
  return `${JSON.stringify(artifact, null, 2)}\n`;
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Evaluator                                                                 */
/* ────────────────────────────────────────────────────────────────────────── */

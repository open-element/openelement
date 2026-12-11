import { classifyBrowserEntryGraphModule } from './browser-entry-graph-artifact-identity.ts';
import type {
  BrowserEntryGraphArtifact,
  BrowserEntryGraphChunk,
  BrowserEntryGraphCore,
  BrowserEntryGraphDiagnostics,
  BrowserEntryGraphIncompleteArtifact,
  BrowserEntryGraphViolation,
} from './browser-entry-graph-artifact-schema.ts';

/** Walk all emitted edges using the same file index for every root. */
export function reachableChunkFiles(
  byFile: ReadonlyMap<string, BrowserEntryGraphChunk>,
  ...roots: string[]
): Set<string> {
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
  return [...new Set(values)].sort(compareStrings);
}

export function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * The ONE definition of "rendered and browser-reachable": a module with
 * `renderedLength > 0` inside a chunk reachable from the entry or an island
 * activation root over static, dynamic or implicit edges. The report-only
 * diagnostics and the Hono predicate share this traversal.
 */
function renderedReachableModules(core: BrowserEntryGraphCore): {
  chunksByFile: Map<string, BrowserEntryGraphChunk>;
  loadedByModule: Map<string, string>;
} {
  const chunksByFile = new Map(core.chunks.map((chunk) => [chunk.file, chunk]));
  const reachable = reachableChunkFiles(
    chunksByFile,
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
  return { chunksByFile, loadedByModule };
}

export function deriveModuleReport(
  core: BrowserEntryGraphCore,
  matches: (id: string) => boolean,
): {
  loadedByModule: Map<string, string>;
  loadedViolations: BrowserEntryGraphViolation[];
  parsedOnlyResidues: string[];
} {
  const { chunksByFile, loadedByModule } = renderedReachableModules(core);
  const loadedGateIds = [...loadedByModule.keys()].filter(matches).sort(compareStrings);
  const parsedOnlyResidues = sortedUnique(
    core.parsedModuleIds.filter((id) => !loadedByModule.has(id) && matches(id)),
  );
  if (!loadedGateIds.length) return { loadedByModule, loadedViolations: [], parsedOnlyResidues };

  const islandClosures = new Map<string, Set<string>>();
  for (const island of core.islands) {
    islandClosures.set(
      island.tag,
      reachableChunkFiles(chunksByFile, island.activationChunkFile ?? island.chunkFile),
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

  return { loadedByModule, loadedViolations, parsedOnlyResidues };
}

/** Derive the report-only diagnostics shared by the writer and evaluator. */
export function deriveBrowserEntryGraphDiagnostics(
  core: BrowserEntryGraphCore,
): BrowserEntryGraphDiagnostics {
  const { loadedByModule } = renderedReachableModules(core);
  const diagnostics: BrowserEntryGraphDiagnostics = {
    executorSupport: [],
    serverPrivate: [],
    authoring: [],
    leafSurface: [],
  };
  for (const moduleId of loadedByModule.keys()) {
    const category = classifyBrowserEntryGraphModule(moduleId, core.element.packageRoot);
    if (category === null) continue;
    diagnostics[category].push(moduleId);
  }
  return {
    executorSupport: sortedUnique(diagnostics.executorSupport),
    serverPrivate: sortedUnique(diagnostics.serverPrivate),
    authoring: sortedUnique(diagnostics.authoring),
    leafSurface: sortedUnique(diagnostics.leafSurface),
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

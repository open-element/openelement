/**
 * browser-entry-graph-artifact.ts — contract, diagnostics and lightweight
 * evaluator for `<clientOutDir>/.vite/oe-browser-entry-graph.json`.
 *
 * Internal build plumbing (no package export, no Vite import, report-only).
 * The observer plugin (`browser-entry-graph.ts`) emits this deterministic
 * machine-path-free artifact; `evaluateBrowserEntryGraphArtifact` verifies the
 * emitted chunk/island structure and confirms no `hono` package module reached
 * a browser chunk.
 */

import { ISLAND_ACTIVATION_PREFIX } from './ssg/document-island-catalogue.ts';
import {
  classifyBrowserEntryGraphModule,
  isBrowserEntryGraphAppRoot,
  isNormalizedBrowserEntryGraphModuleId,
  isNormalizedBrowserEntryGraphRelativePath,
  isNormalizedBrowserEntryGraphVirtualModuleId,
  normalizeBrowserEntryGraphModuleId,
} from './browser-entry-graph-artifact-identity.ts';

export {
  classifyBrowserEntryGraphModule,
  isBrowserEntryGraphAppRoot,
  isNormalizedBrowserEntryGraphModuleId,
  isNormalizedBrowserEntryGraphRelativePath,
  isNormalizedBrowserEntryGraphVirtualModuleId,
  normalizeBrowserEntryGraphModuleId,
};

export const BROWSER_ENTRY_GRAPH_SCHEMA_VERSION = 2;
export const BROWSER_ENTRY_GRAPH_KIND = 'open-browser-entry-graph';
export const BROWSER_ENTRY_GRAPH_ARTIFACT_FILE = '.vite/oe-browser-entry-graph.json';
export const BROWSER_ENTRY_GRAPH_PRODUCER = '@openelement/router';
export const STYLE_ASSET_VIRTUAL_MODULE_PREFIX = '\0oe-style-asset:';

export const VERBATIM_VIRTUAL_MODULES: ReadonlySet<string> = new Set([
  '\0empty-preact-rts',
  '\0oe-tailwind-components.js',
]);
export const VIRTUAL_PLAIN_ID: RegExp = /^[A-Za-z0-9_.:-]+$/u;
export const VIRTUAL_HELPER_ROOTS: readonly string[] = ['\0vite/', '\0rolldown/'];
export const STYLE_SCOPE_TAG: RegExp = /^[a-z][a-z0-9._-]*$/u;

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

export const SERVER_PRIVATE_RELATIVE_MODULES = [
  'src/internal/compiled/serializer/serialize-program.ts',
  'src/internal/compiled/server/index.ts',
  'src/internal/compiled/server/shared.ts',
] as const;

export const AUTHORING_RELATIVE_MODULES = [
  'src/index.ts',
  'src/client-only.ts',
  'src/no-blocks.ts',
  'src/base.ts',
  'src/open-element.ts',
  'src/open-element-implementation.ts',
] as const;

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

export const GENERATED_ELEMENT_RELATIVE_PREFIX = 'src/internal/compiled/generated-element/';

export type BrowserEntryGraphModuleCategory =
  | 'executorSupport'
  | 'serverPrivate'
  | 'authoring'
  | 'leafSurface';

export interface BrowserEntryGraphModule {
  id: string;
  renderedLength: number;
}

export interface BrowserEntryGraphChunk {
  file: string;
  isEntry: boolean;
  isDynamicEntry: boolean;
  facadeModuleId: string | null;
  imports: string[];
  dynamicImports: string[];
  implicitlyLoadedBefore: string[];
  modules: BrowserEntryGraphModule[];
}

export interface BrowserEntryGraphIsland {
  tag: string;
  specifier: string;
  moduleId: string;
  strategy: string;
  chunkFile: string;
  activationChunkFile?: string;
}

export interface BrowserEntryGraphDiagnostics {
  executorSupport: string[];
  serverPrivate: string[];
  authoring: string[];
  leafSurface: string[];
}

export interface BrowserEntryGraphViolation {
  moduleId: string;
  chunkFile: string;
  islands: string[];
}

export interface BrowserEntryGraphApp {
  root: string;
  outDir: string;
  base: string;
}

export interface BrowserEntryGraphElement {
  packageRoot: string;
  version: string;
}

export interface BrowserEntryGraphEntry {
  moduleId: string;
  chunkFile: string;
}

export interface BrowserEntryGraphProducer {
  package: string;
  version: string;
}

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
  parsedModuleIds: string[];
}

export interface BrowserEntryGraphArtifact extends BrowserEntryGraphCore {
  diagnostics: BrowserEntryGraphDiagnostics;
}

export interface BrowserEntryGraphIncompleteArtifact {
  schemaVersion: typeof BROWSER_ENTRY_GRAPH_SCHEMA_VERSION;
  kind: typeof BROWSER_ENTRY_GRAPH_KIND;
  status: 'incomplete';
  reason: string;
  diagnostics: string[];
}

export type BrowserEntryGraphVerdict = 'MET' | 'VIOLATED' | 'UNPROVEN';

export interface BrowserEntryGraphEvaluation {
  verdict: BrowserEntryGraphVerdict;
  reason: string | null;
  detail: string | null;
  honoViolations: BrowserEntryGraphViolation[];
  parsedOnlyHonoResidues: string[];
  diagnostics: BrowserEntryGraphDiagnostics;
  loadedModuleCount: number;
  chunkCount: number;
  islandCount: number;
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sortedUnique(values: Iterable<string>): string[] {
  return Array.from(new Set(values)).toSorted(compareStrings);
}

function reachableChunkFiles(
  byFile: ReadonlyMap<string, BrowserEntryGraphChunk>,
  ...roots: string[]
): Set<string> {
  const reached = new Set<string>();
  const pending = [...roots];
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
    if (category !== null) diagnostics[category].push(moduleId);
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

function owningPackageOf(moduleId: string): string | null {
  let path: string = moduleId;
  if (moduleId.startsWith('\0')) {
    if (!moduleId.startsWith(STYLE_ASSET_VIRTUAL_MODULE_PREFIX)) return null;
    const body = moduleId.slice(STYLE_ASSET_VIRTUAL_MODULE_PREFIX.length);
    if (!body.startsWith('file:')) return null;
    path = body.slice('file:'.length).split('\0', 1)[0] ?? '';
    if (path === '') return null;
  }
  if (path.startsWith('pkg:')) {
    const [head, second] = path.slice('pkg:'.length).split('/');
    if (!head) return null;
    return head.startsWith('@') ? `${head}/${second ?? ''}` : head;
  }
  const segments = path.split('/');
  const idx = segments.lastIndexOf('node_modules');
  if (idx === -1) return null;
  const head = segments[idx + 1];
  if (!head) return null;
  return head.startsWith('@') ? `${head}/${segments[idx + 2] ?? ''}` : head;
}

function isHonoModuleId(moduleId: string): boolean {
  return owningPackageOf(moduleId) === 'hono';
}

function unproven(reason: string, detail: string): BrowserEntryGraphEvaluation {
  return {
    verdict: 'UNPROVEN',
    reason,
    detail,
    honoViolations: [],
    parsedOnlyHonoResidues: [],
    diagnostics: { executorSupport: [], serverPrivate: [], authoring: [], leafSurface: [] },
    loadedModuleCount: 0,
    chunkCount: 0,
    islandCount: 0,
  };
}

function isArtifactObject(value: unknown): value is BrowserEntryGraphArtifact {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const rec = value as Record<string, unknown>;
  return (
    rec.schemaVersion === BROWSER_ENTRY_GRAPH_SCHEMA_VERSION &&
    rec.kind === BROWSER_ENTRY_GRAPH_KIND &&
    rec.status === 'complete' &&
    typeof rec.entry === 'object' &&
    rec.entry !== null &&
    Array.isArray(rec.chunks) &&
    Array.isArray(rec.islands) &&
    Array.isArray(rec.parsedModuleIds) &&
    typeof rec.element === 'object' &&
    rec.element !== null
  );
}

/** Verify an emitted browser-entry graph artifact and check Hono absence. */
export function evaluateBrowserEntryGraphArtifact(value: unknown): BrowserEntryGraphEvaluation {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return unproven('artifact-not-an-object', 'the artifact is not a JSON object');
  }
  const rec = value as Record<string, unknown>;
  if (rec.schemaVersion !== BROWSER_ENTRY_GRAPH_SCHEMA_VERSION) {
    return unproven(
      'unsupported-schema-version',
      `unsupported schemaVersion (expected ${BROWSER_ENTRY_GRAPH_SCHEMA_VERSION})`,
    );
  }
  if (rec.kind !== BROWSER_ENTRY_GRAPH_KIND) {
    return unproven('foreign-kind', `expected kind "${BROWSER_ENTRY_GRAPH_KIND}"`);
  }
  if (rec.status === 'incomplete') {
    return unproven('artifact-incomplete', `artifact is incomplete: ${String(rec.reason ?? '')}`);
  }
  if (!isArtifactObject(value)) {
    return unproven('malformed-artifact', 'artifact is missing required graph fields');
  }

  const chunksByFile = new Map(value.chunks.map((chunk) => [chunk.file, chunk]));
  const entryChunk = chunksByFile.get(value.entry.chunkFile);
  if (entryChunk === undefined || !entryChunk.isEntry) {
    return unproven('entry-chunk-missing', `entry chunk "${value.entry.chunkFile}" is missing`);
  }
  if (entryChunk.facadeModuleId !== value.entry.moduleId) {
    return unproven('entry-facade-mismatch', 'entry chunk facade does not match entry.moduleId');
  }

  const activationRoots = value.islands.flatMap(({ activationChunkFile }) =>
    activationChunkFile ? [activationChunkFile] : [],
  );
  const reachable = reachableChunkFiles(chunksByFile, value.entry.chunkFile, ...activationRoots);
  for (const chunk of value.chunks) {
    if (!reachable.has(chunk.file)) {
      return unproven('chunk-unreachable', `chunk "${chunk.file}" is unreachable`);
    }
    for (const ref of [
      ...chunk.imports,
      ...chunk.dynamicImports,
      ...chunk.implicitlyLoadedBefore,
    ]) {
      if (!chunksByFile.has(ref)) {
        return unproven('chunk-reference-dangling', `dangling chunk reference "${ref}"`);
      }
    }
  }

  for (const island of value.islands) {
    const chunk = chunksByFile.get(island.chunkFile);
    const rendered = chunk?.modules.find((m) => m.id === island.moduleId)?.renderedLength ?? 0;
    const activation = island.activationChunkFile;
    const activationChunk = activation ? chunksByFile.get(activation) : undefined;
    const reachesIsland =
      activation === undefined ||
      (activationChunk?.isEntry === true &&
        activationChunk.facadeModuleId?.startsWith(`\0${ISLAND_ACTIVATION_PREFIX}`) === true &&
        reachableChunkFiles(chunksByFile, activation).has(island.chunkFile));
    if (!reachesIsland || rendered <= 0) {
      return unproven('island-attribution-unsure', `unproven island "${island.tag}"`);
    }
  }

  const diagnostics = deriveBrowserEntryGraphDiagnostics(value);
  const { loadedByModule } = renderedReachableModules(value);
  const honoIds = [...loadedByModule.keys()].filter(isHonoModuleId).sort(compareStrings);
  const parsedOnlyHonoResidues = sortedUnique(
    value.parsedModuleIds.filter((id) => !loadedByModule.has(id) && isHonoModuleId(id)),
  );
  const honoViolations: BrowserEntryGraphViolation[] = honoIds.map((moduleId) => {
    const chunkFile = loadedByModule.get(moduleId)!;
    const islands = value.islands
      .filter((island) =>
        reachableChunkFiles(chunksByFile, island.activationChunkFile ?? island.chunkFile).has(
          chunkFile,
        ),
      )
      .map((island) => island.tag)
      .sort(compareStrings);
    return { moduleId, chunkFile, islands };
  });

  return {
    verdict: honoViolations.length > 0 ? 'VIOLATED' : 'MET',
    reason: null,
    detail: null,
    honoViolations,
    parsedOnlyHonoResidues,
    diagnostics,
    loadedModuleCount: loadedByModule.size,
    chunkCount: value.chunks.length,
    islandCount: value.islands.length,
  };
}

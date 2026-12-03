/**
 * Resolve the Element runtime from the client build's module graph (#1544).
 * The anchored package excludes the document-services closure. The bundler
 * groups the remaining modules by the dynamic entries that need them.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'pathe';
import type { Plugin } from 'vite';
import { normalizeSeparators } from '@openelement/element/build-utils';
import { buildError, ClientBuildErrorCode } from '../../internal/error-codes.ts';
import type { ClientBuildChunk } from '../client-asset-manifest.ts';

/** The emitted shared chunk's name (chunkFileNames appends the hash). */
export const ELEMENT_RUNTIME_CHUNK_NAME = 'element-runtime';

/**
 * The package's public entry the identity pass resolves to anchor its root.
 */
export const ELEMENT_RUNTIME_ENTRY_SPECIFIER = '@openelement/element';

/** The resolved grouping identity for the element runtime. */
export interface ElementRuntimeIdentity {
  /** Absolute, separator-normalized @openelement/element package root. */
  packageRoot: string;
  /** Resolved static graph of the narrow document-services entry. */
  documentServices?: ReadonlySet<string>;
}

/** Resolve the document-services closure using the bundler's own module graph. */
export function documentServiceModuleIds(
  root: string,
  getModuleInfo: (id: string) => { importedIds: readonly string[] } | null,
  graphModuleIds?: Iterable<string>,
): ReadonlySet<string> {
  // The resolver-answered id is not necessarily the id the parsed graph is
  // keyed by (a plugin-resolved path can be in native-separator form while the
  // graph stores the bundler's POSIX form). Walking from it would silently
  // return an incomplete closure, so cross to a graph-native id first — and
  // fail closed when no graph id matches: an incomplete exclusion set drags
  // the runtime into the page floor instead of excluding it.
  let rootId = root;
  if (graphModuleIds !== undefined) {
    const graphRoot = graphNativeModuleId(root, graphModuleIds);
    if (graphRoot === undefined || getModuleInfo(graphRoot) === null) {
      throw buildError(
        ClientBuildErrorCode.ELEMENT_RUNTIME_IDENTITY_UNRESOLVED,
        `The client build resolved the document-services entry to ${root}, but the parsed ` +
          `module graph carries no module in that normalized id form — the document-services ` +
          `closure cannot be resolved from the graph, and a partial exclusion set would ship ` +
          `the element runtime in the page floor`,
      );
    }
    rootId = graphRoot;
  }
  const seen = new Set<string>();
  const ids = [rootId];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(...(getModuleInfo(id)?.importedIds ?? []));
  }
  return new Set([...seen].map(normalizeModuleId));
}

/**
 * The bundler's own module id for a resolver-answered id: the first parsed id
 * with the same normalized form (query stripped, separators POSIX), or
 * undefined when the graph carries none. This is identity resolution against
 * the graph the build actually parsed, never a path-suffix guess and never a
 * case fold.
 */
export function graphNativeModuleId(
  resolverId: string,
  graphModuleIds: Iterable<string>,
): string | undefined {
  const wanted = normalizeModuleId(resolverId);
  for (const moduleId of graphModuleIds) {
    if (normalizeModuleId(moduleId) === wanted) return moduleId;
  }
  return undefined;
}

function normalizeModuleId(id: string): string {
  return normalizeSeparators(id.split('?', 1)[0]);
}

/** Claim shared dependencies before the broader island-runtime group captures them. */
export function isDocumentServiceModule(
  id: string,
  identity: ElementRuntimeIdentity | null,
): boolean {
  return identity?.documentServices?.has(normalizeModuleId(id)) === true;
}

/**
 * Derive the element package root from a module id the client build's
 * resolver answered for {@linkcode ELEMENT_RUNTIME_ENTRY_SPECIFIER}. The
 * walk reads package.json upward until the named package anchors the root —
 * the same realpath for workspace-linked builds (the in-repo element
 * package) and installed ones (`node_modules/@openelement/element`) — and
 * fails closed
 * when no ancestor names the package: a layout the walk cannot anchor would
 * make every later match a guess.
 */
export function resolveElementRuntimeIdentity(resolvedEntryId: string): ElementRuntimeIdentity {
  const packageRoot = elementPackageRootOf(resolvedEntryId);
  if (packageRoot !== null) return { packageRoot };
  throw buildError(
    ClientBuildErrorCode.ELEMENT_RUNTIME_IDENTITY_UNRESOLVED,
    `The client build resolved ${ELEMENT_RUNTIME_ENTRY_SPECIFIER} to ${resolvedEntryId}, ` +
      `but no ancestor directory carries a package.json naming ` +
      `"${ELEMENT_RUNTIME_ENTRY_SPECIFIER}" — the element package root cannot be anchored, ` +
      `so the shared runtime chunk would group by guessing`,
  );
}

/**
 * The {@linkcode ELEMENT_RUNTIME_ENTRY_SPECIFIER} package root an absolute
 * module id belongs to, or null when the id is not under a copy of the
 * package. This is the same package.json-name walk
 * {@linkcode resolveElementRuntimeIdentity} anchors the shared chunk on,
 * reused per graph module by {@linkcode elementRuntimeSingleCopyPlugin} —
 * workspace layouts and installed ones anchor identically because the walk
 * reads the manifest, never a path shape.
 *
 * `cache` memoizes one build's directory walks (`null` = no element package
 * at or above that directory), so the cost stays proportional to the
 * distinct directories of the graph rather than its module count.
 */
export function elementPackageRootOf(
  moduleId: string,
  cache?: Map<string, string | null>,
): string | null {
  // A virtual (\0-prefixed) id is not a file and can never sit under an
  // installed package root; skip it before any filesystem walk.
  if (moduleId.startsWith('\0')) return null;
  let dir = dirname(normalizeSeparators(moduleId.split('?', 1)[0]));
  const visited: string[] = [];
  const found = (root: string | null): string | null => {
    if (cache !== undefined) for (const visitedDir of visited) cache.set(visitedDir, root);
    return root;
  };
  for (;;) {
    if (cache !== undefined) {
      const cached = cache.get(dir);
      if (cached !== undefined) return found(cached);
    }
    visited.push(dir);
    const manifestPath = join(dir, 'package.json');
    if (existsSync(manifestPath)) {
      let name: unknown;
      try {
        name = (JSON.parse(readFileSync(manifestPath, 'utf8')) as { name?: unknown }).name;
      } catch {
        // A malformed manifest is not the anchor; keep walking.
      }
      if (name === ELEMENT_RUNTIME_ENTRY_SPECIFIER) return found(dir);
    }
    const parent = dirname(dir);
    if (parent === dir) return found(null);
    dir = parent;
  }
}

/**
 * The group name when the module sits under the resolved package root
 * (query suffixes
 * stripped, separators normalized, prefix boundary exact so a sibling like
 * `element-next/` never matches), undefined otherwise. A null identity —
 * the specifier the identity pass never resolved — matches nothing by
 * construction.
 */
export function elementRuntimeChunkName(
  moduleId: string,
  identity: ElementRuntimeIdentity | null,
): string | undefined {
  if (!identity) return undefined;
  const id = normalizeModuleId(moduleId);
  if (!id.startsWith(`${identity.packageRoot}/`)) return undefined;
  if (identity.documentServices?.has(id)) return undefined;
  return ELEMENT_RUNTIME_CHUNK_NAME;
}

/** Identify runtime chunks without assuming chunk names or a fixed count. */
export function collectElementRuntimeChunks(
  chunks: readonly ClientBuildChunk[],
  identity: ElementRuntimeIdentity | null,
  required = true,
): ReadonlySet<string> {
  if (!identity) {
    throw buildError(
      ClientBuildErrorCode.ELEMENT_RUNTIME_CHUNK_MISSING,
      `The client build produced no identity for ${ELEMENT_RUNTIME_ENTRY_SPECIFIER}`,
    );
  }
  const owners = new Map<string, string>();
  for (const chunk of chunks) {
    for (const id of Object.keys(chunk.modules ?? {})) {
      if (elementRuntimeChunkName(id, identity) === undefined) continue;
      const moduleId = normalizeSeparators(id);
      const owner = owners.get(moduleId);
      if (owner !== undefined && owner !== chunk.fileName) {
        throw buildError(
          ClientBuildErrorCode.ELEMENT_RUNTIME_CHUNK_MISSING,
          `Element runtime module ${moduleId} was emitted in both ${owner} and ${chunk.fileName}`,
        );
      }
      owners.set(moduleId, chunk.fileName);
    }
  }
  if (required && owners.size === 0) {
    throw buildError(
      ClientBuildErrorCode.ELEMENT_RUNTIME_CHUNK_MISSING,
      `The generated island graph has no runtime module under ${identity.packageRoot}`,
    );
  }
  return new Set(owners.values());
}

/** Project statically reached runtime dependencies to emitted asset URLs. */
export function elementRuntimePreloads(
  chunks: readonly ClientBuildChunk[],
  runtimeFiles: ReadonlySet<string>,
  clientBase: string,
): ReadonlyMap<string, readonly string[]> {
  const result = new Map<string, readonly string[]>();
  if (runtimeFiles.size === 0) return result;
  const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const url = (file: string): string => `${clientBase}client/${file}`;
  for (const chunk of chunks) {
    const seen = new Set([chunk.fileName]);
    const pending = [...(chunk.imports ?? [])];
    const preloads: string[] = [];
    for (const file of pending) {
      if (seen.has(file)) continue;
      seen.add(file);
      if (runtimeFiles.has(file)) preloads.push(url(file));
      pending.push(...(byFile.get(file)?.imports ?? []));
    }
    if (preloads.length > 0) result.set(url(chunk.fileName), preloads);
  }
  return result;
}

/** B2: no document entry may statically reach island runtime modules. */
/**
 * #1544's single-runtime rule over the whole reachable graph, as a client
 * build plugin: at most ONE `@openelement/element` package root may be
 * reachable (ADR-0186 F5). The chunk guards above prove the runtime the
 * generated entry imports is homed correctly; they cannot see a package that
 * vendored its own nested runtime copy — that copy's modules are grouped by
 * their own root and ship a second runtime instance with its own module state
 * (lifetimes, claim cursors, signal caches). Composition across the boundary
 * then breaks at runtime with no build signal.
 *
 * The verdict is made in `buildEnd` over the graph Rolldown actually parsed:
 * `moduleParsed` records the first-reached root (the primary), and `buildEnd`
 * scans every module for a second root and locates the importing edge that
 * introduced it. Failing in `buildEnd` is before output generation, so a
 * rejected graph writes nothing; the diagnostic names both roots and the
 * introducing module. `applyToEnvironment` keeps the check on the browser
 * environment: the SSR bundle may legitimately carry a second copy for its
 * own use, and F5 is a client-build guarantee.
 *
 * Cost: one package.json-name walk per distinct directory (memoized), never a
 * copy of the graph and never a package import.
 */
export function elementRuntimeSingleCopyPlugin(): Plugin {
  const rootCache = new Map<string, string | null>();
  let primary: { readonly packageRoot: string; readonly moduleId: string } | null = null;
  return {
    name: 'open:element-runtime-single-copy',
    applyToEnvironment: (environment) => environment.config.consumer === 'client',
    moduleParsed(info) {
      if (primary !== null) return;
      const packageRoot = elementPackageRootOf(info.id, rootCache);
      if (packageRoot !== null) primary = { packageRoot, moduleId: info.id };
    },
    buildEnd() {
      const primaryRoot = primary;
      if (primaryRoot === null) return;
      const moduleIds = [...this.getModuleIds()];
      const foreign = moduleIds.filter((moduleId) => {
        const packageRoot = elementPackageRootOf(moduleId, rootCache);
        return packageRoot !== null && packageRoot !== primaryRoot.packageRoot;
      });
      if (foreign.length === 0) return;
      // The introducing edge is the first import crossing INTO the foreign
      // copy from a module outside it — in practice the component package's
      // compiled module importing its vendored runtime.
      let introducing: { readonly moduleId: string; readonly importer: string } | null = null;
      for (const moduleId of [...foreign].sort()) {
        const packageRoot = elementPackageRootOf(moduleId, rootCache);
        const importer = this.getModuleInfo(moduleId)?.importers.find(
          (candidate) => elementPackageRootOf(candidate, rootCache) !== packageRoot,
        );
        if (importer !== undefined) {
          introducing = { moduleId, importer };
          break;
        }
      }
      const foreignRoots = [
        ...new Set(
          foreign
            .map((moduleId) => elementPackageRootOf(moduleId, rootCache))
            .filter((root): root is string => root !== null),
        ),
      ].sort();
      throw buildError(
        ClientBuildErrorCode.ELEMENT_RUNTIME_DUPLICATE_COPY,
        `[${ClientBuildErrorCode.ELEMENT_RUNTIME_DUPLICATE_COPY}] The client graph resolves ` +
          `${ELEMENT_RUNTIME_ENTRY_SPECIFIER} under more than one package root: ` +
          `${primaryRoot.packageRoot} (first reached by ${primaryRoot.moduleId}) and ` +
          `${foreignRoots.join(', ')}` +
          (introducing === null
            ? ''
            : ` (module ${introducing.moduleId} imported by ${introducing.importer})`) +
          `. Exactly one copy may be reachable, or two runtime instances ship and module state ` +
          `(lifetimes, claim cursors, signal caches) splits across them. Dedupe the dependency ` +
          `(one install of ${ELEMENT_RUNTIME_ENTRY_SPECIFIER}) and rebuild.`,
      );
    },
  };
}

/**
 * B2's own property, asserted on the emitted graph: the client entry must not
 * STATICALLY reach the shared element-runtime chunk.
 *
 * The entry is the one client chunk every page loads, island manifest empty or
 * not, so a static edge from it to the runtime makes the runtime an
 * unconditional download for pages that declared no island — the exact bytes
 * B2 removes. `requireElementRuntimeChunk` above proves the runtime is homed
 * correctly; it says nothing about who can reach it, and a correctly homed
 * runtime is still dragged in when the entry acquires a static edge to any
 * chunk that imports it.
 *
 * Static only, by construction: the walk follows `OutputChunk.imports` and
 * never `dynamicImports`, so the entry's own lazy `import()` of each island
 * activation chunk — and the runtime behind it — is invisible here, which is
 * the point. The eagerly installed document-services surface cannot add a
 * static hop either: its closure is excluded from the runtime identity.
 * A closure that reaches the runtime statically is a page floor, and fails.
 *
 * Fail-closed on the guard's own inputs: a build whose entry chunk cannot be
 * identified fails rather than passing vacuously, because "no entry found" and
 * "entry proven clean" are not the same fact. Zero-island apps legitimately
 * carry no runtime at all; the walk then finds no runtime file to compare
 * against and passes, which is the honest answer — there is nothing to reach.
 */
export function requireEntryStaticGraphFreeOfRuntime(
  chunks: readonly ClientBuildChunk[],
  identity: ElementRuntimeIdentity | null,
  entryModuleId?: string,
): void {
  const entries = chunks.filter((chunk) =>
    entryModuleId === undefined ? chunk.isEntry === true : chunk.facadeModuleId === entryModuleId,
  );
  if (entries.length === 0) {
    throw buildError(
      ClientBuildErrorCode.ENTRY_STATIC_GRAPH_REACHES_RUNTIME,
      `The emitted client build reports no entry chunk (isEntry), so B2's entry-graph guard ` +
        `cannot prove the runtime is unreachable from the page floor — the guard fails instead ` +
        `of passing vacuously`,
    );
  }
  const runtimeFiles = new Set(
    chunks
      .filter((chunk) =>
        [chunk.facadeModuleId ?? '', ...Object.keys(chunk.modules ?? {})].some(
          (rawId) => rawId !== '' && elementRuntimeChunkName(rawId, identity) !== undefined,
        ),
      )
      .map((chunk) => chunk.fileName),
  );
  if (runtimeFiles.size === 0) return;
  const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const queue = entries.map((chunk) => chunk.fileName);
  // Breadth-first parent links, so a failure can name the whole hop sequence
  // that carried the edge instead of only its last hop.
  const parent = new Map<string, string | null>(entries.map((chunk) => [chunk.fileName, null]));
  const pathTo = (file: string): string[] => {
    const path: string[] = [];
    for (let at: string | null = file; at !== null; at = parent.get(at) ?? null) path.unshift(at);
    return path;
  };
  for (const file of queue) {
    if (runtimeFiles.has(file)) {
      throw buildError(
        ClientBuildErrorCode.ENTRY_STATIC_GRAPH_REACHES_RUNTIME,
        `The emitted client entry statically reaches the shared element runtime: ` +
          `${pathTo(file).join(' -> ')}. ` +
          `A page whose island manifest is empty would download the runtime anyway (B2), so ` +
          `the build fails instead of shipping the pre-B2 floor`,
      );
    }
    for (const imported of byFile.get(file)?.imports ?? []) {
      if (!byFile.has(imported) || parent.has(imported)) continue;
      parent.set(imported, file);
      queue.push(imported);
    }
  }
}

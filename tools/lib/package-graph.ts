/**
 * Shared package graph utilities for openElement workspace tooling.
 *
 * Reads packages/<name>/package.json, builds an internal dependency graph,
 * and provides topological sorting / cycle detection used by graph:check and
 * release tasks.
 */

import { resolve } from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { formatError } from '@openelement/element';
import { RETAINED_PACKAGE_NAMES } from './release-roster.ts';
import { extractStaticModuleSpecifiers } from './typescript-ast.ts';

export interface PackageInfo {
  name: string;
  version: string;
  dir: string;
  deps: string[];
  exports: unknown;
  importKeys: Set<string>;
  importValues: Record<string, string>;
}

export function npmTarballName(pkg: Pick<PackageInfo, 'name' | 'version'>): string {
  return `${pkg.name.replace('@', '').replace('/', '-')}-${pkg.version}.tgz`;
}

export function tarballPath(pkg: Pick<PackageInfo, 'dir' | 'name' | 'version'>): string {
  return `${pkg.dir}/${npmTarballName(pkg)}`;
}

/**
 * Normalize an @openelement/* specifier to its package base, or null when the
 * specifier is not internal (or points at the package itself).
 */
export function normalizeInternalDep(specifier: string, self: string): string | null {
  const prefix = '@openelement/';
  if (!specifier.startsWith(prefix)) return null;
  const rest = specifier.slice(prefix.length);
  const slashIndex = rest.indexOf('/');
  const base = slashIndex === -1 ? specifier : prefix + rest.slice(0, slashIndex);
  return base === self ? null : base;
}

/**
 * Normalize a dependency specifier to its @openelement/* package base.
 * Non-internal specifiers pass through unchanged; only self-references
 * normalize to null. Deliberately NOT the same contract as
 * normalizeInternalDep: check-package-graph scans arbitrary specifiers and
 * needs the pass-through form.
 */
export function normalizeDep(dep: string, self: string): string | null {
  if (!dep.startsWith('@openelement/')) return dep;
  return normalizeInternalDep(dep, self);
}

export function extractOpenImports(source: string): string[] {
  return [
    ...new Set(
      extractStaticModuleSpecifiers(source)
        .map(({ value }) => value)
        .filter((value) => value.startsWith('@openelement/')),
    ),
  ];
}

function collectInternalDeps(dir: string, exports: unknown, self: string): string[] {
  const deps = new Set<string>();
  const srcDir = `${dir}/src`;

  function scanFile(relativePath: string): void {
    const cleanPath = relativePath.replace(/^\.\//, '');
    try {
      const text = readFileSync(`${dir}/${cleanPath}`, 'utf8');
      for (const specifier of extractOpenImports(text)) {
        const base = normalizeInternalDep(specifier, self);
        if (base) deps.add(base);
      }
    } catch {
      // Ignore missing export targets.
    }
  }

  // Scan src/ if present.
  try {
    const entries = readdirSync(srcDir, { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) continue;
      if (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx')) continue;
      const entryPath = `${entry.parentPath}/${entry.name}`;
      const text = readFileSync(entryPath, 'utf8');
      for (const specifier of extractOpenImports(text)) {
        const base = normalizeInternalDep(specifier, self);
        if (base) deps.add(base);
      }
    }
  } catch {
    // Packages without src are allowed.
  }

  // Scan declared export entry points (e.g. packages/create/cli.ts).
  if (typeof exports === 'string') {
    scanFile(exports);
  } else if (exports && typeof exports === 'object') {
    for (const value of Object.values(exports as Record<string, unknown>)) {
      if (typeof value === 'string') scanFile(value);
    }
  }

  return [...deps];
}

export async function readPackage(dir: string): Promise<PackageInfo | null> {
  const path = `${dir}/package.json`;
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  let json: {
    name?: string;
    version?: string;
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    exports?: unknown;
  };
  try {
    json = JSON.parse(raw);
  } catch (error) {
    // Fail loud (#753): a silently skipped package vanishes from every gate
    // that derives from readPackages() (interface snapshot, graph:check,
    // publish order) while those gates stay green.
    throw new Error(
      `${path} is not valid JSON; refusing to silently drop the package: ${formatError(error)}`,
    );
  }
  const name = json.name;
  if (!name) return null;
  // The dependency declaration (dependencies + peers) is the manifest's
  // import surface: workspace members declare `@openelement/*` here with
  // `workspace:*`.
  const imports: Record<string, string> = { ...json.dependencies, ...json.peerDependencies };
  const declaredDeps = Object.keys(imports)
    .map((specifier) => normalizeInternalDep(specifier, name))
    .filter((specifier): specifier is string => specifier !== null);
  const sourceDeps = collectInternalDeps(dir, json.exports, name);
  const deps = [...new Set([...declaredDeps, ...sourceDeps])];
  return {
    name,
    version: json.version ?? '',
    dir,
    deps,
    exports: json.exports,
    importKeys: new Set(Object.keys(imports)),
    importValues: imports,
  };
}

export async function readPackages(packagesDir = 'packages'): Promise<PackageInfo[]> {
  const packages: PackageInfo[] = [];
  for (const name of await readdir(packagesDir, { withFileTypes: true })) {
    if (!name.isDirectory()) continue;
    const info = await readPackage(`${packagesDir}/${name.name}`);
    if (info) packages.push(info);
  }
  return packages.sort((a, b) => a.name.localeCompare(b.name));
}

/** Pin package export specifiers to workspace sources, independent of node_modules. */
export function workspacePaths(
  packages: PackageInfo[],
  include?: (source: string) => boolean,
): Record<string, string[]> {
  const paths: Record<string, string[]> = {};
  for (const pkg of packages) {
    const exports = typeof pkg.exports === 'string' ? { '.': pkg.exports } : pkg.exports;
    for (const [subpath, source] of Object.entries(exports ?? {})) {
      if (typeof source !== 'string' || (include && !include(source))) continue;
      const specifier = subpath === '.' ? pkg.name : `${pkg.name}/${subpath.replace(/^\.\//, '')}`;
      paths[specifier] = [resolve(pkg.dir, source.replace(/^\.\//, ''))];
    }
  }
  return paths;
}

export function buildDependencyGraph(packages: PackageInfo[]): Map<string, string[]> {
  const graph = new Map<string, string[]>();
  for (const pkg of packages) {
    const normalized = pkg.deps
      .map((dep) => normalizeInternalDep(dep, pkg.name))
      .filter((dep): dep is string => dep !== null);
    graph.set(pkg.name, [...new Set(normalized)]);
  }
  return graph;
}

export function detectCycles(graph: Map<string, string[]>): string[][] {
  const cycles: string[][] = [];
  const visited = new Set<string>();
  const recStack = new Set<string>();

  function dfs(node: string, path: string[]): void {
    visited.add(node);
    recStack.add(node);
    path.push(node);

    for (const neighbor of graph.get(node) ?? []) {
      if (!visited.has(neighbor)) {
        dfs(neighbor, [...path]);
      } else if (recStack.has(neighbor)) {
        const cycleStart = path.indexOf(neighbor);
        if (cycleStart !== -1) {
          const cycle = path.slice(cycleStart);
          cycle.push(neighbor);
          cycles.push(cycle);
        }
      }
    }

    recStack.delete(node);
  }

  for (const node of graph.keys()) {
    if (!visited.has(node)) dfs(node, []);
  }

  return cycles;
}

export function topologicalSort(graph: Map<string, string[]>): string[] {
  const inDegree = new Map<string, number>();
  const allNodes = [...graph.keys()];
  const nodeSet = new Set(allNodes);
  const dependents = new Map<string, string[]>();

  for (const node of allNodes) {
    inDegree.set(node, 0);
    dependents.set(node, []);
  }

  for (const [node, deps] of graph) {
    for (const dep of deps) {
      if (nodeSet.has(dep)) {
        inDegree.set(node, (inDegree.get(node) ?? 0) + 1);
        dependents.get(dep)!.push(node);
      }
    }
  }

  const queue: string[] = [];
  for (const [node, degree] of inDegree) {
    if (degree === 0) queue.push(node);
  }

  const sorted: string[] = [];
  while (queue.length > 0) {
    queue.sort();
    const node = queue.shift()!;
    sorted.push(node);

    for (const neighbor of dependents.get(node) ?? []) {
      const newDegree = (inDegree.get(neighbor) ?? 1) - 1;
      inDegree.set(neighbor, newDegree);
      if (newDegree === 0) queue.push(neighbor);
    }
  }

  if (sorted.length !== allNodes.length) {
    const remaining = allNodes.filter((node) => !sorted.includes(node));
    throw new Error(
      `Graph has a cycle involving: ${remaining.join(', ')}. ` +
        `Sorted ${sorted.length}/${allNodes.length} nodes.`,
    );
  }

  return sorted;
}

function sortPackages(packages: PackageInfo[]): PackageInfo[] {
  const byName = new Map(packages.map((pkg) => [pkg.name, pkg]));
  const order = topologicalSort(buildDependencyGraph(packages));
  return order.map((name) => byName.get(name)!);
}

/**
 * Group workspace packages by version (#849). The single-release-line checks
 * in check-package-graph.ts and publish-npm.ts both aggregate this map; a
 * size > 1 means the workspace is not on one release line.
 */
export function packagesByVersion(packages: PackageInfo[]): Map<string, string[]> {
  const versions = new Map<string, string[]>();
  for (const pkg of packages) {
    const list = versions.get(pkg.version) ?? [];
    list.push(pkg.name);
    versions.set(pkg.version, list);
  }
  return versions;
}

export function releasePublishOrder(packages: PackageInfo[]): PackageInfo[] {
  // Publish-priority ranking derived from the ONE retained roster
  // (tools/lib/release-roster.ts -> docs/release/release-state.json), whose
  // declaration order IS the publish-priority permutation: dependency-lean
  // packages first. A new retained package enters in release-state.json and
  // is ranked there; a name outside the roster publishes last, and the
  // dependency check below still throws if that puts a dependent before its
  // dependency (#828).
  const releasePriority: readonly string[] = RETAINED_PACKAGE_NAMES;
  const topological = sortPackages(packages);
  const rank = new Map(releasePriority.map((name, index) => [name, index]));
  const ordered = [...topological].sort(
    (a, b) =>
      (rank.get(a.name) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.name) ?? Number.MAX_SAFE_INTEGER),
  );
  const position = new Map(ordered.map((pkg, index) => [pkg.name, index]));

  for (const pkg of ordered) {
    for (const dep of pkg.deps) {
      const base = normalizeInternalDep(dep, pkg.name);
      if (!base) continue;
      const depIndex = position.get(base);
      if (depIndex === undefined) continue;
      const pkgIndex = position.get(pkg.name)!;
      if (depIndex > pkgIndex) {
        throw new Error(
          `Package publish order is invalid: ${pkg.name} appears before dependency ${base}.`,
        );
      }
    }
  }

  return ordered;
}

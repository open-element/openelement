/**
 * Package identity by the nearest `package.json`, walking up — the ONE
 * package.json ancestry walker (DUP-09).
 *
 * Two questions are asked constantly across the build, and before this module
 * they had drifted into four hand-written walks with different bounds and
 * different name rules (12 vs 16 levels, nearest manifest vs manifest NAMING a
 * package vs an installed `node_modules` search, and two private copies in
 * generated identity normalization):
 *
 * - "what package owns this module?" — {@linkcode owningPackageName} /
 *   {@linkcode nearestPackageRoot} (the nearest manifest, whatever its name);
 * - "where is the installed COPY of package X that this module resolves
 *   against?" — {@linkcode owningPackageRoot} (walk until a manifest NAMES X) and
 *   {@linkcode installedPackageRoot} (walk the `node_modules` search paths the
 *   way Node's bare-specifier resolution does).
 *
 * THE RULE, STATED ONCE. Every walk starts in a directory, reads at most
 * {@linkcode PACKAGE_ANCESTRY_DEPTH_LIMIT} ancestors, and stops at the
 * filesystem root; an unreadable or malformed `package.json` is not an anchor
 * and never aborts a walk. A PACKAGE-IDENTITY test, never a path test: a
 * dependency installed under `node_modules/` inside the project root (the
 * ordinary install layout, the pnpm store layout) and a workspace link resolve
 * to the dependency's own name alike. Every consumer of package identity in the
 * Router reads this module; none keeps a private walk — the dev runtime
 * pre-bundle decision's installed-copy test in `dev-island-client.ts` included,
 * and `packages/router/__tests__/package-identity-walk.test.ts` structurally
 * rejects a private package-ancestry loop anywhere else in the package.
 *
 * BOUND: the depth limit is a fail-fast guard against pathological trees, not a
 * layout promise — the deepest supported install layout (a pnpm store entry
 * under `node_modules/.pnpm/<pkg>@<version>/node_modules/<pkg>/…`) is well inside
 * it, and a walk that hits the bound answers "not found" instead of guessing.
 *
 * The Compiler package owns its own producer-side walkers
 * (`component-package-build/installed-package.ts`): it is the Router's
 * dependency and cannot import this module, so those two walks are unified
 * inside the Compiler package instead. That boundary is registered in
 * `docs/architecture/seams.md`.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'pathe';

/**
 * The ONE ancestry bound: how many parent directories a package walk probes
 * before answering "not found". A depth guard, not a layout promise.
 */
export const PACKAGE_ANCESTRY_DEPTH_LIMIT = 12;

/** One package.json document, read leniently (callers validate the fields they need). */
export interface PackageManifest {
  readonly name?: unknown;
  readonly version?: unknown;
}

/** Read and parse `<dir>/package.json`; undefined when absent or unreadable. */
export function readPackageManifestAt(dir: string): PackageManifest | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    return typeof parsed === 'object' && parsed !== null ? (parsed as PackageManifest) : undefined;
  } catch {
    return undefined;
  }
}

/** The package name of the nearest package.json at or above `dir`. */
export function packageNameAt(dir: string): string | undefined {
  let current = dir;
  for (let depth = 0; depth < PACKAGE_ANCESTRY_DEPTH_LIMIT; depth++) {
    const parsed = readPackageManifestAt(current);
    if (parsed !== undefined && typeof parsed.name === 'string' && parsed.name !== '') {
      return parsed.name;
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}

/** The name of the nearest enclosing package.json, walking up from `file`. */
export function owningPackageName(file: string): string | undefined {
  return packageNameAt(dirname(file));
}

/** The nearest enclosing package root directory (where its package.json lives). */
export function nearestPackageRoot(file: string): string | undefined {
  let current = dirname(file);
  for (let depth = 0; depth < PACKAGE_ANCESTRY_DEPTH_LIMIT; depth++) {
    if (existsSync(join(current, 'package.json'))) return current;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}

/**
 * The nearest enclosing package root whose package.json NAMES `packageName`,
 * walking up from `file` — the directory a consumer anchors a manifest load at,
 * so the walked module's own install tree (workspace link, pnpm store, plain
 * tarball dir) answers without any name-based resolution.
 *
 * `cache` memoizes directory walks for one build (`key` dir → root, or `null`
 * for "no such package at or above this directory"). It is valid for ONE
 * `packageName`; a caller sharing it between names would mix answers.
 */
export function owningPackageRoot(
  file: string,
  packageName: string,
  cache?: Map<string, string | null>,
): string | undefined {
  // Walked directories, so one cache write covers the whole path segment.
  const visited: string[] = [];
  let current = dirname(file);
  for (let depth = 0; depth < PACKAGE_ANCESTRY_DEPTH_LIMIT; depth++) {
    if (cache !== undefined) {
      const cached = cache.get(current);
      if (cached !== undefined) {
        for (const dir of visited) cache.set(dir, cached);
        return cached ?? undefined;
      }
    }
    visited.push(current);
    const parsed = readPackageManifestAt(current);
    if (parsed !== undefined && parsed.name === packageName) {
      if (cache !== undefined) for (const dir of visited) cache.set(dir, current);
      return current;
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  if (cache !== undefined) for (const dir of visited) cache.set(dir, null);
  return undefined;
}

/**
 * The installed copy of `packageName` on the `node_modules` search path above
 * `startDir`, the way Node's bare-specifier resolution walks. Returns the
 * package root (the directory holding its package.json), or undefined when the
 * package is not installed anywhere above the start directory.
 */
export function installedPackageRoot(startDir: string, packageName: string): string | undefined {
  let current = startDir;
  for (let depth = 0; depth < PACKAGE_ANCESTRY_DEPTH_LIMIT; depth++) {
    const candidate = join(current, 'node_modules', ...packageName.split('/'));
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}

/**
 * The installed package's name and version, or undefined when the package is
 * not installed above `startDir` or its manifest carries no usable version.
 */
export function installedPackageManifest(
  startDir: string,
  packageName: string,
): { readonly root: string; readonly name: string; readonly version: string } | undefined {
  const root = installedPackageRoot(startDir, packageName);
  if (root === undefined) return undefined;
  const manifest = readPackageManifestAt(root);
  if (manifest === undefined) return undefined;
  if (typeof manifest.version !== 'string' || manifest.version === '') return undefined;
  return {
    root,
    name: typeof manifest.name === 'string' ? manifest.name : packageName,
    version: manifest.version,
  };
}

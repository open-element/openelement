/**
 * Package identity by the nearest `package.json`, walking up — the ONE
 * package.json ancestry walker (DUP-09), Node-only.
 *
 * Two questions are asked constantly across the build, and before this module
 * they had drifted into hand-written walks with different bounds and different
 * name rules (12 vs 16 levels, nearest manifest vs manifest NAMING a package vs
 * an installed `node_modules` search, and two private copies in generated
 * identity normalization):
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
 * to the dependency's own name alike.
 *
 * OWNERSHIP (DUP-09). This module is the ONE implementation, and it lives in
 * the Compiler package because the Compiler is the Router's dependency (the
 * edge never runs the other way): the Compiler's producer build
 * (`internal/compiler/component-package-build/installed-package.ts`) and the
 * Router (through its `vite/internal/package-identity.ts` façade, which
 * re-exports this module and keeps the per-build memo contract) both consume
 * it. No consumer keeps a private walk; the Router's structural guard,
 * the Compiler's structural guard and the repo-wide private-walk boundary all
 * reject a second package-ancestry loop. The seam is registered in
 * `docs/architecture/seams.md`.
 *
 * SEPARATOR RULE. Callers hand in either platform spelling — Vite module ids
 * use `/` even on win32, native directory joins use `\` — so every entry point
 * normalizes the caller's path before it touches the filesystem, and every
 * ANSWERED path is normalized back to the POSIX spelling (`/`). One identity
 * answers the same root on every platform, and the directory memo below is
 * keyed in that same answer spelling, so a consumer mixing spellings over one
 * build never fragments the cache into two walks.
 *
 * BOUND: the depth limit is a fail-fast guard against pathological trees, not a
 * layout promise — the deepest supported install layout (a pnpm store entry
 * under `node_modules/.pnpm/<pkg>@<version>/node_modules/<pkg>/…`) is well inside
 * it, and a walk that hits the bound answers "not found" instead of guessing.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';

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

/** One package resolved from an installed `node_modules` tree. */
export interface InstalledPackage {
  /** The package root (the directory holding `package.json`), POSIX-spelled. */
  readonly root: string;
  /** The `package.json` `name`. */
  readonly name: string;
  /** The `package.json` version. */
  readonly version: string;
}

/** The host's path separator, read once (the walks are Node-only). */
const PATH_SEPARATOR: string = sep;

/**
 * Convert any caller spelling to the host spelling `node:path` walks with.
 * POSIX hosts treat `\` as a separator too (the rule the Router's walks always
 * had), so a win32-spelled id resolves on a POSIX host and vice versa.
 */
function toPlatformPath(path: string): string {
  return PATH_SEPARATOR === '/' ? path.replaceAll('\\', '/') : path.replaceAll('/', '\\');
}

/** Convert a walked host path back to the POSIX spelling every answer uses. */
function toAnswerPath(path: string): string {
  return PATH_SEPARATOR === '/' ? path : path.replaceAll('\\', '/');
}

/** Read and parse `<directory>/package.json`; undefined when absent or unreadable. */
export function readPackageManifestAt(directory: string): PackageManifest | undefined {
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(join(toPlatformPath(directory), 'package.json'), 'utf8'),
    );
    return typeof parsed === 'object' && parsed !== null ? (parsed as PackageManifest) : undefined;
  } catch {
    return undefined;
  }
}

/** The package name of the nearest package.json at or above `directory`. */
export function packageNameAt(directory: string): string | undefined {
  let current = toPlatformPath(directory);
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
  return packageNameAt(dirname(toPlatformPath(file)));
}

/** The nearest enclosing package root directory (where its package.json lives). */
export function nearestPackageRoot(file: string): string | undefined {
  let current = dirname(toPlatformPath(file));
  for (let depth = 0; depth < PACKAGE_ANCESTRY_DEPTH_LIMIT; depth++) {
    if (existsSync(join(current, 'package.json'))) return toAnswerPath(current);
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
 * `packageName`; a caller sharing it between names would mix answers. Keys and
 * values are the POSIX answer spelling, so a build mixing id spellings shares
 * one memo.
 */
export function owningPackageRoot(
  file: string,
  packageName: string,
  cache?: Map<string, string | null>,
): string | undefined {
  // Walked directories, so one cache write covers the whole path segment.
  const visited: string[] = [];
  let current = toPlatformPath(dirname(toPlatformPath(file)));
  for (let depth = 0; depth < PACKAGE_ANCESTRY_DEPTH_LIMIT; depth++) {
    const key = toAnswerPath(current);
    if (cache !== undefined) {
      const cached = cache.get(key);
      if (cached !== undefined) {
        for (const directory of visited) cache.set(directory, cached);
        return cached ?? undefined;
      }
    }
    visited.push(key);
    const parsed = readPackageManifestAt(current);
    if (parsed !== undefined && parsed.name === packageName) {
      if (cache !== undefined) for (const directory of visited) cache.set(directory, key);
      return key;
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  if (cache !== undefined) for (const directory of visited) cache.set(directory, null);
  return undefined;
}

/**
 * The installed copy of `packageName` on the `node_modules` search path above
 * `startDirectory`, the way Node's bare-specifier resolution walks. Returns the
 * package root (the directory holding its package.json, POSIX-spelled), or
 * undefined when the package is not installed anywhere above the start
 * directory.
 */
export function installedPackageRoot(
  startDirectory: string,
  packageName: string,
): string | undefined {
  let current = toPlatformPath(startDirectory);
  for (let depth = 0; depth < PACKAGE_ANCESTRY_DEPTH_LIMIT; depth++) {
    const candidate = join(current, 'node_modules', ...packageName.split('/'));
    if (existsSync(join(candidate, 'package.json'))) return toAnswerPath(candidate);
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}

/**
 * The installed package's name and version, or undefined when the package is
 * not installed above `startDirectory` or its manifest carries no usable
 * version (the caller's contract then decides whether that is a fallback or a
 * fail-closed refusal).
 */
export function installedPackageManifest(
  startDirectory: string,
  packageName: string,
): InstalledPackage | undefined {
  const root = installedPackageRoot(startDirectory, packageName);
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

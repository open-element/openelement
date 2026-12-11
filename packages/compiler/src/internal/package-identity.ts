/**
 * Package identity by the host's package scope — the ONE package-identity
 * source (DUP-09), Node-only.
 *
 * Two questions are asked constantly across the build:
 *
 * - "what package owns this module?" — {@linkcode owningPackageName} /
 *   {@linkcode nearestPackageRoot} (the nearest package scope, whatever its
 *   name);
 * - "where is the installed COPY of package X that this module resolves
 *   against?" — {@linkcode owningPackageRoot} and
 *   {@linkcode installedPackageRoot} (the copy Node's bare-specifier
 *   resolution reaches from the caller's directory).
 *
 * THE RULE, STATED ONCE. Package identity is a FACT the host owns: Node's
 * standard `module.findPackageJSON()` answers the package scope of a file URL
 * and the resolved package.json of a bare specifier from a base URL. This
 * module is a thin, deterministic adapter over that contract — no
 * package.json ancestry loop lives in production code, so the previous
 * hand-written walks (with their 12/16-level bounds and slightly different
 * name rules) are gone. A PACKAGE-IDENTITY answer, never a path test: the
 * ordinary install layout, the pnpm store layout and a workspace link all
 * resolve to the owning package alike, because the host resolver decides.
 *
 * OWNERSHIP (DUP-09). This module is the ONE adapter, and it lives in the
 * Compiler package because the Compiler is the Router's dependency (the edge
 * never runs the other way): the Compiler's producer build
 * (`internal/compiler/component-package-build/installed-package.ts`) and the
 * Router (through its `vite/internal/package-identity.ts` façade, which
 * re-exports this module and keeps the per-build memo contract) both consume
 * it. The Router structural guard, the Compiler structural guard and the
 * repo-wide private-walk boundary assert that no second package-identity
 * implementation (and no ancestry loop) reappears.
 *
 * SEPARATOR RULE. Callers hand in either platform spelling — Vite module ids
 * use `/` even on win32, native directory joins use `\` — so every entry point
 * normalizes the caller's path before it builds the file URL, and every
 * ANSWERED path is normalized back to the POSIX spelling (`/`). One identity
 * answers the same root on every platform.
 *
 * UNAVAILABLE HOST. This module is imported only by Node-hosted build code
 * (Vite plugin host, CLI, package producer). It deliberately has no
 * browser/worker fallback: a non-Node host cannot answer package identity and
 * must not call it.
 */

import { readFileSync, realpathSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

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

/** The host's path separator, read once (the adapter is Node-only). */
const PATH_SEPARATOR: string = sep;

/**
 * Convert any caller spelling to the host spelling `node:path`/`node:url` use.
 * POSIX hosts treat `\` as a separator too (the rule the Router's identities
 * always had), so a win32-spelled id resolves on a POSIX host and vice versa.
 */
function toPlatformPath(path: string): string {
  return PATH_SEPARATOR === '/' ? path.replaceAll('\\', '/') : path.replaceAll('/', '\\');
}

/** Remove the Windows namespace prefix from drive and UNC file paths. */
function withoutWindowsNamespace(path: string): string {
  if (PATH_SEPARATOR === '/') return path;
  return path.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\(?=[a-z]:\\)/i, '');
}

/** Convert a host path back to the POSIX spelling every answer uses. */
function toAnswerPath(path: string): string {
  return PATH_SEPARATOR === '/' ? path : withoutWindowsNamespace(path).replaceAll('\\', '/');
}

/**
 * A synthetic base URL inside `directory`: package resolution starts at the
 * directory, exactly as Node resolves a bare specifier written in a file there.
 * The file need not exist.
 */
function baseUrlIn(directory: string): URL {
  return pathToFileURL(join(toPlatformPath(directory), '__open_element_base__.js'));
}

/**
 * The host's package.json path for one DIRECTORY's package scope. A directory
 * URL keeps the caller's spelling (no realpath rewrite) and works for a
 * directory whose files need not exist.
 */
function hostScopeOfDirectory(directory: string): string | undefined {
  try {
    // A directory specifier must carry its trailing slash: without it Node
    // resolves the directory like a module (and answers the PARENT scope).
    const url = pathToFileURL(toPlatformPath(directory));
    const href = url.href.endsWith('/') ? url.href : `${url.href}/`;
    const found = findPackageJSON(href);
    if (found === undefined) return undefined;
    // Node answers the package root itself when the query is that root's
    // directory URL; callers need the package.json path.
    return found.endsWith('package.json') ? found : join(found, 'package.json');
  } catch {
    return undefined;
  }
}

/** The host's package.json path for the package scope containing `file`. */
function hostScopeOfFile(file: string): string | undefined {
  return hostScopeOfDirectory(dirname(toPlatformPath(file)));
}

/** The host's package.json path for a bare `specifier` resolved from `base`. */
function hostResolvedPackageJson(specifier: string, base: URL): string | undefined {
  try {
    return findPackageJSON(specifier, base);
  } catch {
    return undefined;
  }
}

/**
 * Restore the caller's directory spelling on a host answer. Node resolves
 * symlinked roots (macOS `/var` -> `/private/var`, pnpm store links) to their
 * real path; consumers pass the spelling they were given and compare answers
 * against it, so an answer is re-anchored on the caller's spelling when the
 * host returned a real path for the same location.
 */
function restoreSpelling(packageJson: string, inputDirectory: string): string {
  // Normalize before dirname so a namespaced UNC share keeps its root boundary.
  const answer = dirname(withoutWindowsNamespace(packageJson));
  const input = toPlatformPath(inputDirectory);
  let realInput: string;
  try {
    realInput = withoutWindowsNamespace(realpathSync(input));
  } catch {
    return toAnswerPath(answer);
  }
  const platformAnswer = toPlatformPath(answer);
  if (platformAnswer === realInput || platformAnswer.startsWith(realInput + PATH_SEPARATOR)) {
    return toAnswerPath(input + platformAnswer.slice(realInput.length));
  }
  // The answer is an ancestor of the caller's real path: map the same ancestor
  // back onto the caller's spelling.
  if (realInput.startsWith(platformAnswer + PATH_SEPARATOR)) {
    const relative = realInput.slice(platformAnswer.length + 1).split(PATH_SEPARATOR);
    let ancestor = input;
    for (let level = 0; level < relative.length; level += 1) ancestor = dirname(ancestor);
    return toAnswerPath(ancestor);
  }
  return toAnswerPath(answer);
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
  // A directory input: resolve a synthetic file inside it through the host so
  // the answer is the package scope that directory lives in.
  const scoped = hostScopeOfDirectory(directory);
  if (scoped === undefined) return undefined;
  const parsed = readPackageManifestAt(dirname(scoped));
  return typeof parsed?.name === 'string' && parsed.name !== '' ? parsed.name : undefined;
}

/** The name of the nearest enclosing package.json, owning `file`. */
export function owningPackageName(file: string): string | undefined {
  const scoped = hostScopeOfFile(file);
  if (scoped === undefined) return undefined;
  const parsed = readPackageManifestAt(dirname(scoped));
  return typeof parsed?.name === 'string' && parsed.name !== '' ? parsed.name : undefined;
}

/** The nearest enclosing package root directory (where its package.json lives). */
export function nearestPackageRoot(file: string): string | undefined {
  const scoped = hostScopeOfFile(file);
  if (scoped === undefined) return undefined;
  return restoreSpelling(scoped, dirname(toPlatformPath(file)));
}

/**
 * The package root a consumer anchors a manifest load at for `packageName`
 * from `file`: the nearest package scope when that scope's manifest NAMES
 * `packageName`, otherwise undefined.
 *
 * The host contract identifies the file's OWN package scope; it does not
 * expose "skip this scope and climb to an outer manifest with a given name",
 * and deliberately so — a file inside a nested package belongs to that nested
 * package. A caller asking for a different package name gets "unknown"
 * instead of a guessed ancestor.
 *
 * `cache` memoizes answers for one build (`key` = the caller's directory in
 * POSIX spelling → root, or `null` for "not this package"). It is valid for
 * ONE `packageName`; a caller sharing it between names would mix answers.
 * Keys and values are the POSIX answer spelling, so a build mixing id
 * spellings shares one memo.
 */
export function owningPackageRoot(
  file: string,
  packageName: string,
  cache?: Map<string, string | null>,
): string | undefined {
  const platformFile = toPlatformPath(file);
  const directory = dirname(platformFile);
  const key = toAnswerPath(directory);
  if (cache !== undefined) {
    const cached = cache.get(key);
    if (cached !== undefined) return cached ?? undefined;
  }
  const nearest = nearestPackageRoot(file);
  const answer =
    nearest !== undefined && readPackageManifestAt(nearest)?.name === packageName
      ? nearest
      : undefined;
  if (cache !== undefined) cache.set(key, answer ?? null);
  return answer;
}

/**
 * The installed copy of `packageName` on the `node_modules` search path at or
 * above `startDirectory`, resolved by the host the way Node resolves a bare
 * specifier written in a file there. Returns the package root (the directory
 * holding its package.json, POSIX-spelled), or undefined when the host cannot
 * resolve the package.
 */
export function installedPackageRoot(
  startDirectory: string,
  packageName: string,
): string | undefined {
  const packageJson = hostResolvedPackageJson(packageName, baseUrlIn(startDirectory));
  return packageJson === undefined ? undefined : restoreSpelling(packageJson, startDirectory);
}

/**
 * The installed package's name and version, or undefined when the host cannot
 * resolve the package from `startDirectory` or its manifest carries no usable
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

/**
 * Whether the host resolver is available in this process. Node-only build code
 * may check it before calling identity helpers; there is no fallback walk.
 */
export function packageIdentityAvailable(): boolean {
  return typeof findPackageJSON === 'function';
}

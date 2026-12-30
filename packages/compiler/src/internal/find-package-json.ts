import { existsSync, statSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_JSON = 'package.json';
const NODE_MODULES = 'node_modules';

function isDirectoryPath(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Walk from `startDirectory` up to the filesystem root and return the nearest
 * `package.json`. Returns `undefined` instead of throwing when none exists.
 */
function nearestPackageJson(startDirectory: string): string | undefined {
  let current = resolve(startDirectory);
  for (;;) {
    const candidate = join(current, PACKAGE_JSON);
    if (isFile(candidate)) return candidate;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

function baseDirectoryOf(base: string | URL | undefined): string | undefined {
  const value = base ?? import.meta.url;
  if (value instanceof URL) {
    if (value.protocol !== 'file:') return undefined;
    try {
      const path = fileURLToPath(value);
      return value.pathname.endsWith('/') ? path : dirname(path);
    } catch {
      return undefined;
    }
  }
  if (typeof value !== 'string' || value.length === 0) return undefined;
  if (value.startsWith('file:')) {
    try {
      const url = new URL(value);
      const path = fileURLToPath(url);
      return url.pathname.endsWith('/') ? path : dirname(path);
    } catch {
      return undefined;
    }
  }
  if (value.includes('://')) return undefined;
  return value.endsWith('/') || value.endsWith(sep) || isDirectoryPath(value)
    ? resolve(value)
    : dirname(resolve(value));
}

interface BarePackageRequest {
  readonly packageName: string;
  readonly subpath: string;
}

function parseBareSpecifier(specifier: string): BarePackageRequest | undefined {
  if (
    specifier.length === 0 ||
    specifier.startsWith('.') ||
    specifier.startsWith('/') ||
    specifier.startsWith('#') ||
    isAbsolute(specifier)
  ) {
    return undefined;
  }
  const parts = specifier.split('/');
  const packageName = specifier.startsWith('@')
    ? parts.length >= 2 && parts[0].length > 1 && parts[1].length > 0
      ? `${parts[0]}/${parts[1]}`
      : undefined
    : parts[0];
  if (packageName === undefined) return undefined;
  return { packageName, subpath: parts.slice(specifier.startsWith('@') ? 2 : 1).join('/') };
}

function resolveBarePackage(
  request: BarePackageRequest,
  startDirectory: string,
): string | undefined {
  let current = resolve(startDirectory);
  for (;;) {
    const packageRoot = join(current, NODE_MODULES, ...request.packageName.split('/'));
    const manifest = join(packageRoot, PACKAGE_JSON);
    if (isFile(manifest)) {
      if (request.subpath.length === 0) return manifest;
      return nearestPackageJson(join(packageRoot, request.subpath));
    }
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

/**
 * Zero-dependency package-scope lookup matching `module.findPackageJSON` for
 * path and `file:` URL queries and bare package specifiers resolved from `base`.
 *
 * Unlike native `findPackageJSON` (which delegates to ESM module resolution and
 * throws `ERR_MODULE_NOT_FOUND` / `ERR_UNSUPPORTED_RESOLVE_REQUEST` for missing
 * files, directories without slashes, or bare names without a `file:` base), the
 * fallback walks the filesystem directly from `base` (default: this module's
 * `import.meta.url`) and returns `undefined` when no package scope exists.
 */
export function fallbackFindPackageJSON(
  specifier: string | URL,
  base?: string | URL,
): string | undefined {
  if (!(typeof specifier === 'string' || specifier instanceof URL)) return undefined;
  const startDirectory = baseDirectoryOf(base);
  if (startDirectory === undefined) return undefined;

  const input = specifier instanceof URL ? specifier.href : specifier;
  if (input.length === 0) return undefined;

  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(input) && !/^[a-zA-Z]:[\\/]/.test(input);
  const bare = specifier instanceof URL || hasScheme ? undefined : parseBareSpecifier(input);
  if (bare !== undefined) return resolveBarePackage(bare, startDirectory);

  let target: string;
  let directoryHint: boolean;
  let fromFileUrl = false;
  try {
    if (input.startsWith('file:')) {
      const url = new URL(input);
      if (url.protocol !== 'file:') return undefined;
      target = fileURLToPath(url);
      directoryHint = url.pathname.endsWith('/');
      fromFileUrl = true;
    } else if (input.includes('://') || input.startsWith('data:') || input.startsWith('node:')) {
      return undefined;
    } else if (isAbsolute(input)) {
      target = input;
      directoryHint = input.endsWith('/') || input.endsWith(sep);
    } else {
      target = resolve(startDirectory, input);
      directoryHint = input.endsWith('/');
    }
  } catch {
    return undefined;
  }

  if (!existsSync(target) && directoryHint) return undefined;
  // Directory paths and trailing-slash URLs start the walk in the directory
  // itself; `file:` URLs and bare paths without a trailing slash name module
  // locations (matching native's `defaultResolve` + `dirname` walk).
  const isDirStart = directoryHint || (!fromFileUrl && isDirectoryPath(target));
  return nearestPackageJson(isDirStart ? target : dirname(target));
}

/**
 * Resolve the `package.json` owning `specifier`, using native
 * `module.findPackageJSON` on Node 24+ and {@linkcode fallbackFindPackageJSON}
 * elsewhere. Missing modules/packages resolve to `undefined` rather than
 * throwing a resolution error.
 */
export function findPackageJSON(specifier: string | URL, base?: string | URL): string | undefined {
  if (typeof nodeModule.findPackageJSON === 'function') {
    try {
      const found =
        base === undefined
          ? nodeModule.findPackageJSON(specifier)
          : nodeModule.findPackageJSON(specifier, base);
      if (typeof found !== 'string') return undefined;
      if (found.endsWith(PACKAGE_JSON)) return found;
      // Native returns the directory itself for directory URLs; normalize to
      // its package.json and reject unrooted directories that have none.
      const manifest = join(found, PACKAGE_JSON);
      return isFile(manifest) ? manifest : undefined;
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (
        code === 'ERR_MODULE_NOT_FOUND' ||
        code === 'ERR_UNSUPPORTED_RESOLVE_REQUEST' ||
        code === 'ERR_UNSUPPORTED_DIR_IMPORT' ||
        code === 'ERR_INVALID_URL' ||
        code === 'ERR_INVALID_ARG_VALUE'
      ) {
        return undefined;
      }
      throw error;
    }
  }
  return fallbackFindPackageJSON(specifier, base);
}

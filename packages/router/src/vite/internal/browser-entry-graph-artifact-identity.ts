// Module split (ADR-0189): this module owns the artifact's IDENTITY CONTRACT — the machine-independent module-id normalization rule, the retired executor-entry table's ids/digest and the report-only classification helpers. The writer publishes ids through it and the checker rejects non-canonical spellings through the same functions, so the identity rule stays one implementation; the boundary is that it reads paths/hashes only and never a bundle.
/**
 * browser-entry-graph-artifact — id normalization and the retired predicate's
 * ids/digest.
 *
 * Extracted from `browser-entry-graph-artifact.ts` (1424 lines) by the
 * Alpha18 size pass: the artifact/assertion contract is unchanged, only its
 * module boundary moved. The executor-entry table itself RETIRED empty on
 * 2026-12-08 (audit RK-01); this module keeps the digest/spelling helpers so the
 * chops the writer and checker share stay one implementation.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import {
  AUTHORING_RELATIVE_MODULES,
  BROWSER_ENTRY_GRAPH_SCHEMA_VERSION,
  EXECUTOR_ENTRY_RELATIVE_MODULES,
  EXECUTOR_SUPPORT_RELATIVE_MODULES,
  GENERATED_ELEMENT_RELATIVE_PREFIX,
  LEAF_SURFACE_RELATIVE_MODULES,
  SERVER_PRIVATE_RELATIVE_MODULES,
  STYLE_ASSET_VIRTUAL_MODULE_PREFIX,
  STYLE_SCOPE_TAG,
  VERBATIM_VIRTUAL_MODULES,
  VIRTUAL_HELPER_ROOTS,
  VIRTUAL_PLAIN_ID,
  type BrowserEntryGraphModuleCategory,
} from './browser-entry-graph-artifact-schema.ts';

/* ────────────────────────────────────────────────────────────────────────── */
/* Id normalization                                                          */
/* ────────────────────────────────────────────────────────────────────────── */

/** POSIX-separated spelling of a path (the artifact's only separator). */
function toPosixPath(value: string): string {
  return value.replace(/\\/gu, '/');
}

/** Strip one trailing slash (but keep the filesystem root as-is). */
function stripTrailingSlash(value: string): string {
  return value.length > 1 && value.endsWith('/') ? value.slice(0, -1) : value;
}

/**
 * Collapse a pnpm virtual-store suffix to the installed package spelling:
 * `node_modules/.pnpm/<id>/node_modules/<pkg>/…` → `<pkg>/…`. The `.pnpm`
 * directory name embeds the dependency version and peer hash, so keeping it
 * would make the artifact depend on the lockfile layout rather than on the
 * module's identity.
 */
function stripPnpmStorePrefix(suffix: string): string {
  if (!suffix.startsWith('.pnpm/')) return suffix;
  const marker = '/node_modules/';
  const nested = suffix.indexOf(marker);
  return nested === -1 ? suffix : suffix.slice(nested + marker.length);
}

/** The nearest enclosing package.json's `name`, walking up (bounded). */
function owningPackageName(file: string): string | undefined {
  let current = dirname(file);
  for (let depth = 0; depth < 16; depth++) {
    const manifest = `${current}/package.json`;
    if (existsSync(manifest)) {
      try {
        const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { name?: unknown };
        if (typeof parsed.name === 'string' && parsed.name !== '') return parsed.name;
      } catch {
        // An unreadable manifest is not a package anchor; keep walking.
      }
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}

/** The nearest enclosing package root directory (where the manifest lives). */
function owningPackageRoot(file: string): string | undefined {
  let current = dirname(file);
  for (let depth = 0; depth < 16; depth++) {
    if (existsSync(`${current}/package.json`)) return current;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}

/**
 * Normalize one raw bundler module id to the artifact's deterministic,
 * machine-independent spelling:
 *
 * - the style-asset virtual id is decoded (base64url registry key = absolute
 *   sheet path + optional scope tag) and re-anchored through the same path
 *   rule, so the artifact carries `\0oe-style-asset:<workspace path>` and never
 *   the absolute path;
 * - other `\0` virtual ids are kept verbatim only when they are in the frozen
 *   machine-independent set below — an unknown virtual id returns `null`;
 * - an id under a `node_modules` segment keeps only the last install-layout
 *   spelling (`node_modules/<pkg>/…`), with the pnpm store collapsed;
 * - an id under the build's workspace root becomes workspace-relative;
 * - otherwise the nearest package.json gives a `pkg:<name>/<path>` spelling;
 * - anything else returns `null` — the writer must report the artifact as
 *   INCOMPLETE rather than emit an absolute machine path.
 *
 * Query suffixes are stripped (Vite's `?v=`/`?raw` views are the same module);
 * callers treat two raw ids landing on one normalized id as an identity
 * collision and report incomplete rather than guessing.
 */
export function normalizeBrowserEntryGraphModuleId(
  rawId: string,
  workspaceRoot: string,
): string | null {
  if (typeof rawId !== 'string' || rawId === '') return null;
  const queryIndex = rawId.indexOf('?');
  const withoutQuery = queryIndex === -1 ? rawId : rawId.slice(0, queryIndex);
  const id = toPosixPath(withoutQuery);
  if (id === '') return null;
  if (id.startsWith('\0')) return normalizeVirtualModuleIdentity(id, workspaceRoot);
  const normalized = normalizePathIdentity(id, workspaceRoot);
  return normalized !== null && isNormalizedBrowserEntryGraphModuleId(normalized)
    ? normalized
    : null;
}

/**
 * Re-anchor one decoded style-asset registry key (absolute sheet file plus an
 * optional light-root scope tag, NUL-separated) on the same identity rule as
 * every other module id. Returns `null` when the key cannot be placed
 * machine-independently or is not a canonical spelling.
 */
function normalizeStyleAssetRegistryKey(decoded: string, workspaceRoot: string): string | null {
  const separator = decoded.indexOf('\0');
  if (separator !== decoded.lastIndexOf('\0')) return null;
  const filePart = separator === -1 ? decoded : decoded.slice(0, separator);
  const scopeTag = separator === -1 ? null : decoded.slice(separator + 1);
  const queryIndex = filePart.indexOf('?');
  const file = toPosixPath(queryIndex === -1 ? filePart : filePart.slice(0, queryIndex));
  if (file === '') return null;
  let normalizedFile: string | null;
  if (isAbsolute(file)) {
    normalizedFile = normalizePathIdentity(file, workspaceRoot);
  } else {
    normalizedFile = isNormalizedBrowserEntryGraphRelativePath(file) ? file : null;
  }
  if (normalizedFile === null) return null;
  if (scopeTag !== null && !STYLE_SCOPE_TAG.test(scopeTag)) return null;
  return scopeTag === null ? normalizedFile : `${normalizedFile}\0${scopeTag}`;
}

/**
 * Normalize the router client build's style-asset graph id: decode the
 * base64url registry key and publish the canonical, machine-independent
 * spelling. A malformed/undecodable payload or an unplaceable path returns
 * `null` (the writer reports incomplete).
 */
function normalizeStyleAssetVirtualModuleId(id: string, workspaceRoot: string): string | null {
  const body = id.slice(STYLE_ASSET_VIRTUAL_MODULE_PREFIX.length);
  // The canonical spelling is self-describing. The bundler's original spelling
  // is an opaque base64url payload (base64url has no `:`), so the `file:`
  // marker is also how an already-canonical id is told apart from a raw one.
  if (body.startsWith('file:')) {
    return isCanonicalStyleAssetVirtualModuleId(id) ? id : null;
  }
  if (!body.endsWith('.js') || body.length <= '.js'.length) return null;
  const decoded = decodeStrictBase64Url(body.slice(0, -'.js'.length));
  if (decoded === null) return null;
  const key = normalizeStyleAssetRegistryKey(decoded, workspaceRoot);
  if (key === null) return null;
  return `${STYLE_ASSET_VIRTUAL_MODULE_PREFIX}file:${key}`;
}

/** Normalize one virtual id, or `null` when the scheme is unknown/unplaceable. */
function normalizeVirtualModuleIdentity(id: string, workspaceRoot: string): string | null {
  if (id.startsWith(STYLE_ASSET_VIRTUAL_MODULE_PREFIX)) {
    const normalized = normalizeStyleAssetVirtualModuleId(id, workspaceRoot);
    if (normalized === null) return null;
    return isNormalizedBrowserEntryGraphVirtualModuleId(normalized) ? normalized : null;
  }
  return isNormalizedBrowserEntryGraphVirtualModuleId(id) ? id : null;
}

/** The shared absolute-path identity rule (node_modules → workspace → package). */
function normalizePathIdentity(id: string, workspaceRoot: string): string | null {
  const nodeModulesMarker = '/node_modules/';
  if (id.includes(nodeModulesMarker)) {
    const lastIndex = id.lastIndexOf(nodeModulesMarker);
    const suffix = id.slice(lastIndex + nodeModulesMarker.length);
    if (suffix === '') return null;
    const candidate = `node_modules/${stripPnpmStorePrefix(suffix)}`;
    return isNormalizedBrowserEntryGraphRelativePath(candidate) ? candidate : null;
  }

  const workspace = stripTrailingSlash(toPosixPath(workspaceRoot));
  if (workspace !== '' && isAbsolute(id)) {
    const relativePath = toPosixPath(relative(workspace, id));
    if (relativePath !== '' && isNormalizedBrowserEntryGraphRelativePath(relativePath)) {
      return relativePath;
    }
  }

  if (!isAbsolute(id)) {
    // A relative id (rare, but legal for some plugin-supplied modules): accept
    // it only when it is a clean forward-relative spelling.
    return isNormalizedBrowserEntryGraphRelativePath(id) ? id : null;
  }

  const packageRoot = owningPackageRoot(id);
  const packageName = owningPackageName(id);
  if (packageRoot === undefined || packageName === undefined) return null;
  const packageRelative = toPosixPath(relative(packageRoot, id));
  const candidate =
    packageRelative === '' ? `pkg:${packageName}` : `pkg:${packageName}/${packageRelative}`;
  return isNormalizedBrowserEntryGraphRelativePath(candidate) ? candidate : null;
}

/** Strict base64url: a decode/encode round-trip must be byte-identical. */
function decodeStrictBase64Url(payload: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/u.test(payload)) return null;
  const bytes = Buffer.from(payload, 'base64url');
  if (bytes.toString('base64url') !== payload) return null;
  const decoded = bytes.toString('utf8');
  if (!Buffer.from(decoded, 'utf8').equals(bytes)) return null;
  return decoded;
}

/**
 * A canonical, forward-only relative path: no leading `/` or drive letter, no
 * `./`/`../` prefix, no `.`/`..` segment, no empty segment (`a//b`), no
 * trailing `/`, no backslash, query or control character. The exact-match gate
 * compares strings, so a non-canonical spelling is a bypass attempt by
 * construction (e.g. `packages//element/src/…` would never equal the gate id);
 * the checker rejects the artifact instead of judging a different string.
 */
/**
 * The app-root spelling: a workspace-relative directory, OR `.` when the app IS
 * the workspace root.
 *
 * `.` is the honest value for that case — a published consumer installs the app
 * with no workspace file above it, so `relative(workspaceRoot, root)` is empty
 * and there is no directory name to report. The general path predicate rejects
 * `.` because a MODULE or CHUNK id must name a file; an app root is the one field
 * where "here" is a real location. Without this the capture fails closed as
 * `app-root-outside-workspace` for every installed app, which made P1 undecidable
 * exactly where it matters most.
 */
export function isBrowserEntryGraphAppRoot(value: unknown): value is string {
  if (value === '.') return true;
  return isNormalizedBrowserEntryGraphRelativePath(value);
}

export function isNormalizedBrowserEntryGraphRelativePath(value: unknown): value is string {
  if (typeof value !== 'string' || value === '') return false;
  // Control characters (including NUL), backslashes and query suffixes never
  // belong to a canonical artifact path; scan explicitly (a control-character
  // regex is banned repo-wide, and the intent here is a character-class.)
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 0x20 || codePoint === 0x7f) return false;
  }
  if (value.includes('\\') || value.includes('?')) return false;
  if (value.startsWith('/') || value.startsWith('./') || value.startsWith('../')) return false;
  if (/^[A-Za-z]:/u.test(value)) return false;
  if (value.endsWith('/')) return false;
  for (const segment of value.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') return false;
  }
  return true;
}

/**
 * Is this a normalized artifact module id — a canonical relative path, or a
 * `\0` virtual id from the frozen machine-independent set (with the known
 * style-asset scheme decoded and canonicalized)? Anything else is malformed.
 */
export function isNormalizedBrowserEntryGraphModuleId(value: unknown): value is string {
  if (typeof value !== 'string' || value === '') return false;
  if (value.startsWith('\0')) return isNormalizedBrowserEntryGraphVirtualModuleId(value);
  return isNormalizedBrowserEntryGraphRelativePath(value);
}

/**
 * A canonical virtual module id. Unknown `\0` schemes are rejected: a virtual
 * id may embed a machine path (the style-asset scheme does), so publishing an
 * unrecognized one opaque is exactly the leak this contract forbids.
 */
export function isNormalizedBrowserEntryGraphVirtualModuleId(value: unknown): value is string {
  if (typeof value !== 'string' || !value.startsWith('\0')) return false;
  if (value.startsWith(STYLE_ASSET_VIRTUAL_MODULE_PREFIX)) {
    return isCanonicalStyleAssetVirtualModuleId(value);
  }
  if (VERBATIM_VIRTUAL_MODULES.has(value)) return true;
  if (value.startsWith('\0virtual:')) {
    return VIRTUAL_PLAIN_ID.test(value.slice('\0virtual:'.length));
  }
  for (const root of VIRTUAL_HELPER_ROOTS) {
    if (value.startsWith(root)) {
      return isNormalizedBrowserEntryGraphRelativePath(value.slice(root.length));
    }
  }
  return false;
}

/**
 * The canonical style-asset spelling:
 * `\0oe-style-asset:file:<relative path>[\0<scope tag>]`. The `file:` marker is
 * mandatory: a bare path payload would be indistinguishable from a base64url
 * payload (both are path-safe characters), so an artifact still carrying the
 * bundler's opaque spelling is malformed instead of being read as a path.
 */
function isCanonicalStyleAssetVirtualModuleId(value: string): boolean {
  const body = value.slice(STYLE_ASSET_VIRTUAL_MODULE_PREFIX.length);
  if (!body.startsWith('file:')) return false;
  const key = body.slice('file:'.length);
  if (key === '') return false;
  const separator = key.indexOf('\0');
  if (separator !== key.lastIndexOf('\0')) return false;
  const filePath = separator === -1 ? key : key.slice(0, separator);
  if (!isNormalizedBrowserEntryGraphRelativePath(filePath)) return false;
  if (separator === -1) return true;
  return STYLE_SCOPE_TAG.test(key.slice(separator + 1));
}

/* ────────────────────────────────────────────────────────────────────────── */
/* The retired predicate's ids and digest                                     */
/* ────────────────────────────────────────────────────────────────────────── */

/**
 * The digest of the executor-entry table. The table RETIRED empty on
 * 2026-12-08 (audit RK-01): the generic executor it named was deleted in
 * Alpha17, so a four-module denylist could never match and its `MET` was
 * vacuous. The digest still rides every artifact — it is the claim's revision
 * marker, not a gate — so a checker refuses to judge evidence written against
 * another revision of the claim: every pre-retirement artifact (whose digest
 * pins the four deleted ids) is `UNPROVEN` `gate-list-drift`, never read as
 * `MET`.
 */
export function browserEntryGraphGateListDigest(): string {
  const canonical = JSON.stringify({
    schemaVersion: BROWSER_ENTRY_GRAPH_SCHEMA_VERSION,
    executorEntry: [...EXECUTOR_ENTRY_RELATIVE_MODULES],
  });
  return `sha256:${createHash('sha256').update(canonical).digest('hex')}`;
}

/**
 * The executor-entry module ids for a normalized element package root. The
 * table is retired empty (RK-01, 2026-12-08), so this answers `[]`; it stays as
 * the one spelling the writer, evaluator and tests share, so the retirement is
 * expressed once instead of in three places.
 */
export function executorEntryModuleIds(elementPackageRoot: string): string[] {
  return EXECUTOR_ENTRY_RELATIVE_MODULES.map((modulePath) => `${elementPackageRoot}/${modulePath}`);
}

/**
 * LIVENESS REFUTATION for the executor-entry table (audit RK-01): answer `true`
 * exactly when `table` is NON-empty and NONE of its entries resolves under the
 * audited element package root — the all-dead shape whose `MET` is vacuous. The
 * writer turns a positive answer into an `incomplete` capture, which the
 * checker reports as `UNPROVEN` (exit 2), never as `MET`; the router suite also
 * pins the same property as a test canary. With today's RETIRED EMPTY table the
 * canary is inert by construction: there is no denylist left to be dead.
 *
 * `rawElementPackageRoot` is the build's absolute, resolver-anchored package
 * root; `table` is injectable only so the canary's positive case is testable
 * without changing the shipped table.
 */
export function isExecutorEntryGateListDead(
  rawElementPackageRoot: string,
  table: readonly string[] = EXECUTOR_ENTRY_RELATIVE_MODULES,
): boolean {
  if (table.length === 0) return false;
  return table.every((modulePath) => !existsSync(join(rawElementPackageRoot, modulePath)));
}

/**
 * The sibling `@openelement/protocol` package root, derived from the element
 * root's install spelling (both packages sit side by side in the workspace
 * `packages/` directory and in `node_modules/@openelement/`). Only used for
 * the report-only leaf-surface classification; `null` when the layout does not
 * answer, in which case that id simply stays unclassified.
 */
function siblingProtocolPackageRoot(elementPackageRoot: string): string | null {
  const packageRelativeParent = dirname(elementPackageRoot);
  const packageDirectory = elementPackageRoot.slice(elementPackageRoot.lastIndexOf('/') + 1);
  if (packageDirectory !== 'element') return null;
  if (packageRelativeParent === '.' || packageRelativeParent === '') return null;
  return `${toPosixPath(packageRelativeParent)}/protocol`;
}

/**
 * Classify one loaded module id (exact identity against the report-only
 * tables). Report-only categories never gate.
 */
export function classifyBrowserEntryGraphModule(
  moduleId: string,
  elementPackageRoot: string,
): BrowserEntryGraphModuleCategory | null {
  const inPackage = (modulePath: string) => moduleId === `${elementPackageRoot}/${modulePath}`;
  if (EXECUTOR_SUPPORT_RELATIVE_MODULES.some((modulePath) => inPackage(modulePath))) {
    return 'executorSupport';
  }
  if (SERVER_PRIVATE_RELATIVE_MODULES.some((modulePath) => inPackage(modulePath))) {
    return 'serverPrivate';
  }
  if (AUTHORING_RELATIVE_MODULES.some((modulePath) => inPackage(modulePath))) return 'authoring';
  if (
    LEAF_SURFACE_RELATIVE_MODULES.some((modulePath) => inPackage(modulePath)) ||
    moduleId.startsWith(`${elementPackageRoot}/${GENERATED_ELEMENT_RELATIVE_PREFIX}`)
  ) {
    return 'leafSurface';
  }
  const protocolRoot = siblingProtocolPackageRoot(elementPackageRoot);
  // The wire grammar is not an executor (M09 boundary, ADR-0174); it is the
  // sanctioned generated path's import target.
  if (protocolRoot !== null && moduleId === `${protocolRoot}/src/part-program.ts`) {
    return 'leafSurface';
  }
  return null;
}

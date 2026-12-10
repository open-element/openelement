import { buildStyles } from './build-styles.ts';

/** One registered style edge: the authored import's build-graph coordinates. */
export interface RegisteredStyleRequest {
  /** Resolved edge module id — the registry key, and what resolveId answers. */
  readonly moduleId: string;
  /** The importing module's id as the build graph tracks it. */
  readonly importer: string;
  /** The authored `.css` specifier the generated module imports verbatim. */
  readonly specifier: string;
  /** The sheet file's absolute path — where the intercepting build reads the bytes. */
  readonly file: string;
  /**
   * The light-root component tag this edge's emitted asset is scoped to
   * (alpha15 S lane, S-C1.2). A light root has no shadow boundary, so its
   * sheets leave the build wrapped in native `@scope (<tag>)`; the tag is
   * therefore part of the edge's identity, not a detail of its bytes — two
   * components sharing one sheet file are two resources with two scopes.
   * Absent for a shadow-root edge, whose bytes ship exactly as authored.
   */
  readonly scopeTag?: string;
}

/** Register and return the edges requested by one generated island declaration. */
export function registerStyleEdges(
  context: object,
  importer: string,
  specifiers: readonly string[],
  scopeTag?: string,
): RegisteredStyleRequest[] {
  return specifiers.map((specifier) => {
    const file = styleRequestFile(importer, specifier);
    const request: RegisteredStyleRequest = {
      moduleId: styleRequestKey(file, scopeTag),
      importer,
      specifier,
      file,
      ...(scopeTag === undefined ? {} : { scopeTag }),
    };
    registerStyleRequest(context, request);
    return request;
  });
}

export function registerStyleRequest(context: object, request: RegisteredStyleRequest): void {
  const styles = buildStyles(context);
  styles.requests.set(request.moduleId, request);
  styles.importers.set(cleanImporterId(request.importer), request.scopeTag);
}

export function styleEdgesForFile(context: object, file: string): RegisteredStyleRequest[] {
  const clean = cleanImporterId(file);
  return [...buildStyles(context).requests.values()].filter((request) => request.file === clean);
}

export function clearStyleRequests(context: object): void {
  const styles = buildStyles(context);
  styles.requests.clear();
  styles.importers.clear();
  styles.devResourceEdges.clear();
}

export function cleanImporterId(importerId: string): string {
  return importerId.split('?', 1)[0]!;
}

/**
 * The separator between a sheet file and the light-root scope tag in one
 * edge's registry key. `\0` can never appear in a path or a tag name, so a
 * scoped key can never collide with a plain file key.
 */
const SCOPE_KEY_SEPARATOR = '\0';

/**
 * The registry key for one authored edge: the sheet file's resolved path,
 * plus the importing component's light-root scope tag when it has one. Query
 * suffixes on the importer id (dev-time cache busting) are stripped, so
 * recompiles re-register under one key; the full relative path keeps
 * same-named sheets in sibling subdirectories distinct edges. The scope
 * tag rides the key because the emitted asset is a different resource per
 * scope: a light root's sheet is served wrapped in `@scope (<tag>)`.
 *
 * Registering an edge passes the tag explicitly (the caller is the compile
 * that just proved it); the intercept supplies the scope stored for its importer. Both paths land on one key for one edge, and a disagreement
 * can only fail closed at the intercept — never emit an unscoped asset.
 */
export function styleRequestModuleId(
  importerId: string,
  specifier: string,
  scopeTag?: string,
): string {
  // The key must carry the specifier's full relative path. The former
  // directory-plus-filename form collapsed `./a/style.css` and
  // `./b/style.css` from one importer onto a single key, so the later edge
  // silently overwrote the first in the registry and both virtual edges
  // resolved to the last-registered file.
  return styleRequestKey(styleRequestFile(importerId, specifier), scopeTag);
}

function styleRequestKey(file: string, scopeTag?: string): string {
  return scopeTag === undefined ? file : `${file}${SCOPE_KEY_SEPARATOR}${scopeTag}`;
}

/**
 * The sheet file's absolute path for one authored edge: the importing
 * module's directory joined with the authored specifier. Relative specifiers
 * only (the compiler refuses bare ones), so the join is total. Parent
 * segments (`../theme.css`) resolve lexically against the directory — the key
 * must be the path the bundler's resolver lands on, never a verbatim `..`
 * id no lookup can match.
 */
export function styleRequestFile(importerId: string, specifier: string): string {
  const clean = cleanImporterId(importerId);
  const segments = clean.slice(0, clean.lastIndexOf('/')).split('/');
  for (const segment of specifier.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') segments.pop();
    else segments.push(segment);
  }
  return segments.join('/');
}

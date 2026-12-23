/** Host-agnostic route and asset contracts shared by app and build drivers. */
export type OpenElementRouteKind = 'page' | 'api';

/**
 * One node of the host-agnostic route tree: the matched URL `path` and route
 * kind, the source and module paths the drivers resolve, the optional
 * registered tag and param names, and the nested `children`.
 */
export interface OpenElementRouteNode {
  kind: OpenElementRouteKind;
  path: string;
  filePath?: string;
  importPath?: string;
  tagName?: string;
  paramNames?: string[];
  children?: OpenElementRouteNode[];
  meta?: Record<string, unknown>;
}

/**
 * Normalize path separators and collapse duplicates.
 *
 * - Backslashes and forward slashes are replaced with the chosen separator.
 * - Repeated separators are collapsed to a single separator.
 */
export function normalizeSeparators(path: string, sep: '/' | '-' = '/'): string {
  if (!path) return '';
  const normalized = path.replace(/[\\/]/g, sep);
  const duplicateRe = sep === '-' ? /-{2,}/g : /\/{2,}/g;
  return normalized.replace(duplicateRe, sep);
}

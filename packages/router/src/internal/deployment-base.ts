/**
 * Deployment base ownership shared by the server runtime and the SSG
 * prerenderer.
 *
 * A site deployed under a Vite `base` (for example `/sub/`) serves public URLs
 * with that prefix. Route records and middleware patterns stay route-relative,
 * while the Request handed to middleware and loaders must carry the public
 * URL. Both owners read the same normalization here:
 *
 * - {@linkcode deploymentBasePath} turns a configured base (path, relative
 *   spelling, or absolute URL) into a route-relative prefix; root is `''`.
 * - {@linkcode stripDeploymentBase} maps a public request pathname back to
 *   the route-relative pathname. A pathname outside the configured base is
 *   left untouched, so runtimes that strip the base before dispatch keep
 *   their existing behavior.
 * - {@linkcode buildRequestPath} joins a deployment base and a route path into
 *   the public request path the static/dynamic/i18n prerenderers use.
 */

/** Normalize a configured deployment base to a prefix without trailing slash; root is `''`. */
export function deploymentBasePath(base: string | undefined): string {
  if (!base) return '';
  let pathname = base.trim();
  if (!pathname) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(pathname)) {
    try {
      pathname = new URL(pathname).pathname;
    } catch {
      return '';
    }
  } else if (pathname === '.' || pathname === './') {
    return '';
  }
  if (!pathname.startsWith('/')) pathname = `/${pathname}`;
  let end = pathname.length;
  while (end > 0 && pathname.charCodeAt(end - 1) === 47) end -= 1;
  const trimmed = pathname.slice(0, end);
  return trimmed === '' ? '' : trimmed;
}

/**
 * Strip an optional deployment base prefix from a request pathname.
 * `base` must already be normalized by {@linkcode deploymentBasePath}.
 */
export function stripDeploymentBase(pathname: string, base: string): string {
  if (base === '') return pathname;
  if (pathname === base) return '/';
  if (pathname.startsWith(`${base}/`)) return pathname.slice(base.length);
  return pathname;
}

/** Public request path for one prerendered document: base + route path. */
export function buildRequestPath(base: string | undefined, targetPath: string): string {
  const prefix = deploymentBasePath(base);
  const path = targetPath.startsWith('/') ? targetPath : `/${targetPath}`;
  return prefix === '' ? path : `${prefix}${path}`;
}

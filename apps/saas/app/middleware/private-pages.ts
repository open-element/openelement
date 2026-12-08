import type { Middleware } from '@openelement/element';

/**
 * The private page set whose response must never enter a shared cache (audit
 * V6-M4).
 *
 * "Private" means the page's loader requires a signed-in user (it redirects to
 * `/login`) or an issuer-controlled admin role (it answers 404 for everyone
 * else): admin, checkout, notes, upload, workspace-records, workspaces. The
 * previous policy was a hand-written two-path regex (`workspaces|upload`) that
 * silently missed four private pages, and nothing tied it to the loaders.
 *
 * The router's middleware modules cannot import the compiled route modules, so
 * this list is the one declaration and
 * `apps/saas/app/__tests__/private-pages.test.ts` derives the expected set
 * from the page routes' own auth gates (the same `redirect('/login')` /
 * `requireAdmin(` facts the loaders execute) and fails on drift in either
 * direction.
 */
export const PRIVATE_PAGE_PATHS: readonly string[] = Object.freeze([
  '/admin',
  '/checkout',
  '/notes',
  '/upload',
  '/workspace-records',
  '/workspaces',
]);

/** True when `pathname` names a private page (a trailing slash is the same page). */
export function isPrivatePagePath(pathname: string): boolean {
  const path = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  return PRIVATE_PAGE_PATHS.includes(path);
}

const privatePages: Middleware = async (request, next) => {
  const response = await next();
  if (isPrivatePagePath(new URL(request.url).pathname)) {
    response.headers.set('cache-control', 'no-store');
  }
  return response;
};

export default privatePages;

/**
 * V6-M4 guard: the private-page no-store policy is derived from the loaders'
 * own auth gates, not a stale hand list.
 *
 * The middleware module cannot import the compiled page routes, so the path
 * list is one declaration; this test derives the expected set from the route
 * sources (a page is private exactly when a `../route-logic/*` module its page
 * imports calls `redirect('/login')` or `requireAdmin(`) and fails on drift in
 * either direction. It also exercises the middleware response behavior.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from 'vitest';
import privatePages, {
  PRIVATE_PAGE_PATHS,
  isPrivatePagePath,
} from '../middleware/private-pages.ts';

const SAAS_ROOT = new URL('../../', import.meta.url);
const ROUTES_ROOT = fileURLToPath(new URL('app/routes/', SAAS_ROOT));

/** The auth gates a private page's loader executes. */
const AUTH_GATE = /redirect\(\s*['"`]\/login['"`]|requireAdmin\(/u;

interface PageRoute {
  path: string;
  file: string;
}

/** Every page route file (`*.tsx`; API routes are `.ts` and keep their own headers). */
async function pageRoutes(): Promise<PageRoute[]> {
  const entries = await readdir(ROUTES_ROOT, { recursive: true, withFileTypes: true });
  const routes: PageRoute[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.tsx')) continue;
    const file = join(entry.parentPath, entry.name);
    const relativeFile = relative(ROUTES_ROOT, file).split('\\').join('/');
    const withoutExtension = relativeFile.slice(0, -'.tsx'.length);
    const path =
      withoutExtension === 'index' ? '/' : `/${withoutExtension.replace(/\/index$/u, '')}`;
    routes.push({ path, file });
  }
  if (routes.length === 0) throw new Error('no page routes found under app/routes');
  return routes.sort((a, b) => a.path.localeCompare(b.path));
}

/** Derive the private page set from each page's imported route logic. */
async function derivePrivatePagePaths(): Promise<string[]> {
  const privatePaths: string[] = [];
  for (const route of await pageRoutes()) {
    const source = await readFile(route.file, 'utf8');
    const logicImports = [...source.matchAll(/from\s+'(\.\.?\/[^']*route-logic\/[^']+)'/gu)].map(
      (match) => fileURLToPath(new URL(match[1]!, pathToFileURL(route.file))),
    );
    if (logicImports.length === 0) continue;
    let gated = false;
    for (const logicFile of logicImports) {
      if (AUTH_GATE.test(await readFile(logicFile, 'utf8'))) gated = true;
    }
    if (gated) privatePaths.push(route.path);
  }
  return privatePaths.sort();
}

test('the middleware private-page list matches the loaders that gate them', async () => {
  const derived = await derivePrivatePagePaths();
  // The derivation itself must not silently shrink: the six known-gated pages
  // are the floor, and the exact set is the assertion.
  expect(derived.length).toBeGreaterThanOrEqual(6);
  expect([...PRIVATE_PAGE_PATHS].sort()).toEqual(derived);
});

test('the previous two-path policy would fail this guard (drift is detectable)', async () => {
  // Mutation proof: the pre-fix policy's set is a strict subset, so the guard
  // above cannot stay green if the list regresses to it.
  const derived = await derivePrivatePagePaths();
  const legacy = ['/upload', '/workspaces'];
  expect(legacy).not.toEqual(derived);
  expect(derived.filter((path) => !legacy.includes(path)).length).toBeGreaterThan(0);
});

test('the matcher covers each private page and its trailing-slash spelling only', () => {
  for (const path of PRIVATE_PAGE_PATHS) {
    expect(isPrivatePagePath(path), path).toEqual(true);
    expect(isPrivatePagePath(`${path}/`), `${path}/`).toEqual(true);
  }
  for (const publicPath of [
    '/',
    '/login',
    '/signup',
    '/recover',
    '/reset-password',
    '/magic-link',
    '/auth/callback',
    '/api/session-token',
    '/api/attachment-download',
    '/notes/123',
  ]) {
    expect(isPrivatePagePath(publicPath), publicPath).toEqual(false);
  }
});

test('the middleware stamps no-store on private responses and leaves public ones alone', async () => {
  const next = () => Promise.resolve(new Response('ok'));
  for (const path of PRIVATE_PAGE_PATHS) {
    const response = await privatePages(new Request(`http://localhost${path}`), next);
    expect(response.headers.get('cache-control'), path).toEqual('no-store');
  }
  for (const path of ['/', '/login', '/api/session-token']) {
    const response = await privatePages(new Request(`http://localhost${path}`), next);
    expect(response.headers.get('cache-control'), path).toBeNull();
  }
});

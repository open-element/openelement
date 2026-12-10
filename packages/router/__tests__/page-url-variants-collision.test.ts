/**
 * The collision corner of the page URL variants (owner ruling, Alpha19 R2-e):
 * a page declared under a non-default locale prefix.
 *
 * Every page URL variant becomes an ordinary GET-only record INSIDE the one
 * strict table `__routeRecords`; the general shape is pinned in
 * page-url-variants-single-table.test.ts. That derivation has one corner the
 * general fixtures never reach: when the author declares a page under a
 * non-default locale prefix, that page's URL is also the locale expansion of
 * another page.
 *
 *   locales ['en', 'zh'], defaultLocale 'en'
 *   `/`        index.tsx        → zh alias `/zh`, twin `/zh/`
 *   `/docs`    docs/index.tsx   → zh alias `/zh/docs`, twin `/zh/docs/`
 *   `/zh/docs` zh/docs.tsx      → declared page: OWNS `/zh/docs`, twin `/zh/docs/`
 *   `/404`     404.tsx           → no variant
 *
 * The zh alias of `/docs` lands on the declared page's own path, and the
 * alias twin lands on the declared page's own twin. The matching core does
 * not reject a repeated path — it takes the first full match in registration
 * order — so a table that carries both still answers every request, with two
 * records no request can ever reach.
 *
 * The contract: `pageUrlVariants` drops a candidate whose `path` equals a
 * declared route path (`desc.pageRoutes` / `desc.apiRoutes`) or an earlier
 * variant's path. The declared page stays the owner of its URL.
 *
 *   1. unit — the exact four-entry variant list of the project above;
 *   2. consumer form — the REAL `__routeRecords` of the emitted dev entry,
 *      booted through the real `createWinterCgApp` with stub page handlers:
 *      the answers the two tables give today must not move, the variant
 *      spellings must be answered by the strict table alone, and the one
 *      table must carry no second record for a URL a declared route owns.
 */

import { expect, test } from 'vitest';
import type { RouteEntry } from '@openelement/protocol/framework';
import { buildEntryDescriptor } from '../src/vite/internal/ssg/entry-descriptor.ts';
import { renderEntry } from '../src/vite/internal/ssg/entry-orchestrator.ts';
import { pageUrlVariants } from '../src/vite/internal/ssg/page-url-forms.ts';
import {
  createHttpRouteMiddleware,
  type ServerRouteRecord,
} from '../src/internal/router/http-middleware.ts';
import { createWinterCgApp } from '../src/vite/internal/server-runtime/wintercg.ts';

// ─── The collision project ──────────────────────────────────────────────────

/** A two-locale project (en default, zh prefixed) that declares a page under the zh prefix. */
const COLLISION_PAGES: RouteEntry[] = [
  { path: '/', filePath: 'index.tsx', type: 'page', varName: 'pageIndex' },
  { path: '/docs', filePath: 'docs/index.tsx', type: 'page', varName: 'pageDocs' },
  { path: '/zh/docs', filePath: 'zh/docs.tsx', type: 'page', varName: 'pageZhDocs' },
  { path: '/404', filePath: '404.tsx', type: 'page', varName: 'page404' },
];

const I18N = { locales: ['en', 'zh'], defaultLocale: 'en' };

/** The dev entry of the collision project: the text under test. */
const ENTRY = renderEntry(buildEntryDescriptor(COLLISION_PAGES, { i18n: I18N }));

// ─── Entry-slicing helpers (consumer form) ─────────────────────────────────

const RECORDS_HEAD = 'const __routeRecords = [';

/**
 * The REAL strict table of the emitted entry, evaluated: the array literal of
 * `__routeRecords` with its references stubbed. The literal names only
 * `__apiRouteRecords` and `__pageHandlers[...]`, and every stub page handler
 * table answers GET with `page:` plus its own key — the canonical path of
 * the page whose handler answers.
 */
function strictTableOf(code: string): ServerRouteRecord[] {
  const head = code.indexOf(RECORDS_HEAD);
  if (head === -1) throw new Error('the entry has no __routeRecords array');
  const start = head + RECORDS_HEAD.length;
  const literal = code.slice(start, code.indexOf('];', start));
  const handlers = new Proxy<Record<string, { GET: () => Promise<Response> }>>(
    {},
    {
      get: (_target, key: string) => ({ GET: () => Promise.resolve(new Response(`page:${key}`)) }),
    },
  );
  // The literal is wrapped in an array, as the entry declares it: it begins
  // with a line break, which `return ${literal};` would end early.
  return new Function('__apiRouteRecords', '__pageHandlers', `return [${literal}];`)([], handlers);
}

/** Boot the table the way the generated entry does: one route layer, then the 404 terminal. */
function boot(records: ServerRouteRecord[]): ReturnType<typeof createWinterCgApp> {
  const app = createWinterCgApp();
  app.route(
    createHttpRouteMiddleware(records, {
      methodNotAllowed: (_request, allow) =>
        new Response('Method Not Allowed', { status: 405, headers: { Allow: allow.join(', ') } }),
    }),
  );
  app.notFound(() => new Response('terminal:404', { status: 404 }));
  return app;
}

// ─── Unit: the dropped alias and its twin ───────────────────────────────────

test('pageUrlVariants drops the zh alias of /docs and its twin: the declared /zh/docs page owns both URLs', () => {
  // The twins of `/docs` and of the declared `/zh/docs` page come first, then
  // the root page's zh alias and twin — `/zh` and `/zh/` collide with no
  // declared route, so nothing is dropped for the root page.
  expect(pageUrlVariants(buildEntryDescriptor(COLLISION_PAGES, { i18n: I18N }))).toEqual([
    { id: 'docs/index.tsx::slash', path: '/docs/', canonicalPath: '/docs' },
    { id: 'zh/docs.tsx::slash', path: '/zh/docs/', canonicalPath: '/zh/docs' },
    { id: 'index.tsx::locale:zh', path: '/zh', canonicalPath: '/' },
    { id: 'index.tsx::locale:zh::slash', path: '/zh/', canonicalPath: '/' },
  ]);
  // The same rule under a `fr` default: an author-declared `/en/docs` is not
  // expanded, so only its twin is left.
  const enPrefixed: RouteEntry[] = [
    { path: '/en/docs', filePath: 'en/docs.tsx', type: 'page', varName: 'pageEnDocs' },
  ];
  expect(
    pageUrlVariants(
      buildEntryDescriptor(enPrefixed, { i18n: { locales: ['fr', 'en'], defaultLocale: 'fr' } }),
    ),
  ).toEqual([{ id: 'en/docs.tsx::slash', path: '/en/docs/', canonicalPath: '/en/docs' }]);
});

// ─── Consumer form: the real strict table, booted ──────────────────────────

test('GET /zh/docs answers the declared page that owns the URL (control)', async () => {
  const app = boot(strictTableOf(ENTRY));
  const body = await (await app.request('/zh/docs')).text();
  expect(body, 'GET /zh/docs: the declared page keeps its URL').toBe('page:/zh/docs');
});

test('GET at every variant spelling of the collision project answers its page through the strict table', async () => {
  const app = boot(strictTableOf(ENTRY));
  // `/zh/docs/` is the declared page's own twin: it answers the declared
  // page, never the dropped zh alias of `/docs`.
  const rows: Array<[string, string]> = [
    ['/zh/docs/', 'page:/zh/docs'],
    ['/docs/', 'page:/docs'],
    ['/zh', 'page:/'],
    ['/zh/', 'page:/'],
  ];
  for (const [path, page] of rows) {
    const body = await (await app.request(path)).text();
    expect(body, `GET ${path}: the variant spelling answers its page`).toBe(page);
  }
});

test('PATCH at a variant spelling is answered 405 by the route layer, not by the 404 terminal', async () => {
  const app = boot(strictTableOf(ENTRY));
  const response = await app.request('/zh/docs/', { method: 'PATCH' });
  expect(response.status, 'PATCH /zh/docs/ status').toBe(405);
  expect(response.headers.get('Allow'), 'PATCH /zh/docs/ Allow').toBe('GET, HEAD');
  expect(await response.text(), 'PATCH /zh/docs/ body').toBe('Method Not Allowed');
});

test('every record path of the strict table is unique (control)', () => {
  const paths = strictTableOf(ENTRY).map((record) => record.path);
  expect(
    new Set(paths).size,
    'the one strict table carries no second record for a URL a declared route already owns',
  ).toBe(paths.length);
});

test('the generated route call dispatches records and a trailing argument adds no fallback', async () => {
  const app = createWinterCgApp();
  // Generated entries call the records form in JavaScript.
  Reflect.apply(app.route, app, [
    strictTableOf(ENTRY),
    {
      methodNotAllowed: (_request: Request, allow: readonly string[]) =>
        new Response('custom-405', { status: 405, headers: { Allow: allow.join(', ') } }),
    },
    () => new Response('fallback-answer'),
  ]);
  app.notFound(() => new Response('terminal:404', { status: 404 }));

  const page = await app.request('/zh/docs');
  expect(page.status).toBe(200);
  expect(await page.text()).toBe('page:/zh/docs');

  const rejected = await app.request('/zh/docs', { method: 'PATCH' });
  expect(rejected.status).toBe(405);
  expect(rejected.headers.get('allow')).toBe('GET, HEAD');
  expect(await rejected.text()).toBe('custom-405');

  const missing = await app.request('/missing');
  expect(missing.status).toBe(404);
  expect(await missing.text()).toBe('terminal:404');
});

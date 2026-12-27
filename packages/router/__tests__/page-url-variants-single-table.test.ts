/**
 * Page URL variants in ONE strict routing table (owner ruling, Alpha19 R2-e).
 *
 * The generated server entry used to carry two routing tables: the strict
 * `__routeRecords` (API records + canonical page records) and a second
 * "alias fallback" (`__pageUrlMiddleware`), consulted for GET/HEAD only once
 * the strict table missed, carrying every page's other slash spelling and the
 * locale-prefixed copies. The owner ruled the second table deleted: every
 * variant becomes an ordinary GET-only record INSIDE `__routeRecords`,
 * appended after every canonical record, so a declared route still wins its
 * own URL (the matching core takes the first full match in registration
 * order).
 *
 *   - `pageUrlVariants` (page-url-forms.ts) is the one derivation of the
 *     variant list: the slash twins first, then each locale alias immediately
 *     followed by its own twin;
 *   - `renderEntry` emits each variant as one GET-only record line inside the
 *     `__routeRecords` array literal and registers that table with no
 *     fallback: `app.route(__routeRecords, { methodNotAllowed })`.
 *
 * The request-time consequence — a non-GET/HEAD request at a variant spelling
 * is answered 405 by the route layer instead of falling to the 404 terminal —
 * is pinned against a real dev server in dev-url-parity.test.ts.
 */

import { expect, test } from 'vitest';
import type { RouteEntry } from '@openelement/protocol/framework';
import { buildEntryDescriptor } from '../src/vite/internal/ssg/entry-descriptor.ts';
import { renderEntry } from '../src/vite/internal/ssg/entry-orchestrator.ts';
import { NOT_FOUND_ROUTE_PATH, pageUrlVariants } from '../src/vite/internal/ssg/page-url-forms.ts';
import * as pageUrlForms from '../src/vite/internal/ssg/page-url-forms.ts';

// ─── Shared fixture data and entry-slicing helpers (unit) ──────────────────

/** The canonical page URL set: root, nested route, dynamic route, 404 page. */
const pageRoutes: RouteEntry[] = [
  { path: '/', filePath: 'index.tsx', type: 'page', varName: 'pageIndex' },
  { path: '/docs', filePath: 'docs/index.tsx', type: 'page', varName: 'pageDocs' },
  { path: '/blog/:slug', filePath: 'blog/[slug].tsx', type: 'page', varName: 'pageBlog' },
  { path: '/404', filePath: '404.tsx', type: 'page', varName: 'page404' },
];

const apiRoutes: RouteEntry[] = [
  { path: '/api/probe', filePath: 'api/probe.ts', type: 'api', varName: 'apiProbe' },
  { path: '/api/probe/', filePath: 'api/probe-slash.ts', type: 'api', varName: 'apiProbeSlash' },
];

const I18N = { locales: ['en', 'zh'], defaultLocale: 'en' };

/** Two-locale descriptor (en default, zh prefixed) over the given page routes. */
function localized(routes: RouteEntry[] = pageRoutes) {
  return buildEntryDescriptor(routes, { i18n: I18N });
}

/** The dev/SSR two-locale entry over the page set plus the two API routes. */
function mixedEntry(): string {
  return renderEntry(buildEntryDescriptor([...pageRoutes, ...apiRoutes], { i18n: I18N }));
}

const RECORDS_HEAD = 'const __routeRecords = [';

/**
 * The record lines of the entry's `__routeRecords` array literal, trimmed: the
 * text between `const __routeRecords = [` and the following `];`, one entry
 * per emitted line. Blank lines and comments are not records.
 */
function routeRecordLines(code: string): string[] {
  if (!code.includes(RECORDS_HEAD)) throw new Error('the entry has no __routeRecords array');
  const body = code.slice(code.indexOf(RECORDS_HEAD) + RECORDS_HEAD.length);
  const end = body.indexOf('];');
  if (end === -1) throw new Error('the __routeRecords array literal has no closing `];`');
  return body
    .slice(0, end)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('//'));
}

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

// The canonical record lines the variant records are appended after.
const API_SPREAD_LINE = '...__apiRouteRecords,';
const CANONICAL_PAGE_LINES = [
  '{ id: "index.tsx", path: "/", handlers: __pageHandlers["/"] },',
  '{ id: "docs/index.tsx", path: "/docs", handlers: __pageHandlers["/docs"] },',
  '{ id: "blog/[slug].tsx", path: "/blog/:slug", handlers: __pageHandlers["/blog/:slug"] },',
];
// Every record line of the array literal is emitted with a trailing comma.
const NOT_FOUND_RECORD_LINE = '{ id: "404.tsx", path: "/404", handlers: __pageHandlers["/404"] },';

/**
 * The variant records of the two-locale entry, in emission order: the slash
 * twins (in page order), then each zh alias immediately followed by its twin.
 * The root page has no twin of its own; `/404` has no variant at all.
 */
const TWO_LOCALE_VARIANT_LINES = [
  '{ id: "docs/index.tsx::slash", path: "/docs/", handlers: { GET: __pageHandlers["/docs"].GET } },',
  '{ id: "blog/[slug].tsx::slash", path: "/blog/:slug/", handlers: { GET: __pageHandlers["/blog/:slug"].GET } },',
  '{ id: "index.tsx::locale:zh", path: "/zh", handlers: { GET: __pageHandlers["/"].GET } },',
  '{ id: "index.tsx::locale:zh::slash", path: "/zh/", handlers: { GET: __pageHandlers["/"].GET } },',
  '{ id: "docs/index.tsx::locale:zh", path: "/zh/docs", handlers: { GET: __pageHandlers["/docs"].GET } },',
  '{ id: "docs/index.tsx::locale:zh::slash", path: "/zh/docs/", handlers: { GET: __pageHandlers["/docs"].GET } },',
  '{ id: "blog/[slug].tsx::locale:zh", path: "/zh/blog/:slug", handlers: { GET: __pageHandlers["/blog/:slug"].GET } },',
  '{ id: "blog/[slug].tsx::locale:zh::slash", path: "/zh/blog/:slug/", handlers: { GET: __pageHandlers["/blog/:slug"].GET } },',
];

/** The variants of a single-locale entry: the slash twins, nothing else. */
const SINGLE_LOCALE_VARIANT_LINES = [
  '{ id: "docs/index.tsx::slash", path: "/docs/", handlers: { GET: __pageHandlers["/docs"].GET } },',
  '{ id: "blog/[slug].tsx::slash", path: "/blog/:slug/", handlers: { GET: __pageHandlers["/blog/:slug"].GET } },',
];

/** Everything the deleted alias table left in the entry. */
const RETIRED_ENTRY_TOKENS = [
  '__pageUrlMiddleware',
  '__createRouteMiddleware',
  '@openelement/router/http',
  'trailingSlash',
  'request.method === "GET" || request.method === "HEAD" ?',
];

// ─── Unit: pageUrlVariants — the variant list, in order ────────────────────

test('pageUrlVariants lists the slash twins first, then each zh alias immediately followed by its twin', () => {
  expect(pageUrlVariants(localized())).toEqual([
    { id: 'docs/index.tsx::slash', path: '/docs/', canonicalPath: '/docs' },
    { id: 'blog/[slug].tsx::slash', path: '/blog/:slug/', canonicalPath: '/blog/:slug' },
    { id: 'index.tsx::locale:zh', path: '/zh', canonicalPath: '/' },
    { id: 'index.tsx::locale:zh::slash', path: '/zh/', canonicalPath: '/' },
    { id: 'docs/index.tsx::locale:zh', path: '/zh/docs', canonicalPath: '/docs' },
    { id: 'docs/index.tsx::locale:zh::slash', path: '/zh/docs/', canonicalPath: '/docs' },
    { id: 'blog/[slug].tsx::locale:zh', path: '/zh/blog/:slug', canonicalPath: '/blog/:slug' },
    {
      id: 'blog/[slug].tsx::locale:zh::slash',
      path: '/zh/blog/:slug/',
      canonicalPath: '/blog/:slug',
    },
  ]);
});

test('pageUrlVariants follows the declared default locale, not declaration order', () => {
  const desc = buildEntryDescriptor(pageRoutes, {
    i18n: { locales: ['fr', 'en'], defaultLocale: 'fr' },
  });
  // `en` is the only non-default locale although it is declared second, and
  // the default `fr` is served unprefixed: no `/fr` variant.
  expect(pageUrlVariants(desc).map((variant) => variant.path)).toEqual([
    '/docs/',
    '/blog/:slug/',
    '/en',
    '/en/',
    '/en/docs',
    '/en/docs/',
    '/en/blog/:slug',
    '/en/blog/:slug/',
  ]);
});

test('pageUrlVariants of a single-locale project is only the twins', () => {
  const twinsOnly = [
    { id: 'docs/index.tsx::slash', path: '/docs/', canonicalPath: '/docs' },
    { id: 'blog/[slug].tsx::slash', path: '/blog/:slug/', canonicalPath: '/blog/:slug' },
  ];
  expect(
    pageUrlVariants(
      buildEntryDescriptor(pageRoutes, { i18n: { locales: ['en'], defaultLocale: 'en' } }),
    ),
  ).toEqual(twinsOnly);
  // The default locale declared twice is still a single-locale project.
  expect(
    pageUrlVariants(
      buildEntryDescriptor(pageRoutes, { i18n: { locales: ['en', 'en'], defaultLocale: 'en' } }),
    ),
  ).toEqual(twinsOnly);
});

test('pageUrlVariants of a project without i18n is only the twins', () => {
  expect(pageUrlVariants(buildEntryDescriptor(pageRoutes))).toEqual([
    { id: 'docs/index.tsx::slash', path: '/docs/', canonicalPath: '/docs' },
    { id: 'blog/[slug].tsx::slash', path: '/blog/:slug/', canonicalPath: '/blog/:slug' },
  ]);
});

test('a route already declared under a locale prefix gets no locale variant but keeps its twin', () => {
  // The build's expansion skips such paths (`locales.includes(firstSegment)`):
  // `/zh/docs` is served by the canonical pass, so a `/zh/zh/docs` copy
  // would invent a URL the built site does not have.
  const zhPrefixed: RouteEntry[] = [
    { path: '/zh/docs', filePath: 'zh/docs.tsx', type: 'page', varName: 'pageZhDocs' },
  ];
  expect(pageUrlVariants(localized(zhPrefixed))).toEqual([
    { id: 'zh/docs.tsx::slash', path: '/zh/docs/', canonicalPath: '/zh/docs' },
  ]);
  // The skip keys on a DECLARED locale, not on the default one: with `fr`
  // default, an author-declared `/en/docs` is not expanded either.
  const enPrefixed: RouteEntry[] = [
    { path: '/en/docs', filePath: 'en/docs.tsx', type: 'page', varName: 'pageEnDocs' },
  ];
  expect(
    pageUrlVariants(
      buildEntryDescriptor(enPrefixed, { i18n: { locales: ['fr', 'en'], defaultLocale: 'fr' } }),
    ),
  ).toEqual([{ id: 'en/docs.tsx::slash', path: '/en/docs/', canonicalPath: '/en/docs' }]);
});

test('a page declared with a trailing slash gets the clean spelling as its twin', () => {
  const trailing: RouteEntry[] = [
    { path: '/trail/', filePath: 'trail/index.tsx', type: 'page', varName: 'pageTrail' },
  ];
  expect(pageUrlVariants(buildEntryDescriptor(trailing))).toEqual([
    { id: 'trail/index.tsx::slash', path: '/trail', canonicalPath: '/trail/' },
  ]);
  // The same "other spelling" rule applies to the locale-prefixed copy.
  expect(pageUrlVariants(localized(trailing))).toEqual([
    { id: 'trail/index.tsx::slash', path: '/trail', canonicalPath: '/trail/' },
    { id: 'trail/index.tsx::locale:zh', path: '/zh/trail/', canonicalPath: '/trail/' },
    { id: 'trail/index.tsx::locale:zh::slash', path: '/zh/trail', canonicalPath: '/trail/' },
  ]);
});

test('no variant targets the 404 page, the default locale, the root or a doubled locale prefix', () => {
  const zhPrefixed: RouteEntry[] = [
    { path: '/zh/docs', filePath: 'zh/docs.tsx', type: 'page', varName: 'pageZhDocs' },
  ];
  const cases: Array<[string, ReturnType<typeof buildEntryDescriptor>, string]> = [
    ['en default', localized(), '/en'],
    [
      'fr default',
      buildEntryDescriptor(pageRoutes, { i18n: { locales: ['fr', 'en'], defaultLocale: 'fr' } }),
      '/fr',
    ],
    ['author-declared /zh/docs', localized(zhPrefixed), '/en'],
  ];
  for (const [label, desc, defaultLocalePrefix] of cases) {
    const paths = pageUrlVariants(desc).map((variant) => variant.path);
    expect(
      paths.filter((path) =>
        ['/404', '/404/', '/zh/404', '/zh/404/', '/zh/zh/docs', '/zh/zh/docs/', '/'].includes(path),
      ),
      `${label}: no error-document, doubled-prefix or root variant`,
    ).toEqual([]);
    expect(
      paths.filter(
        (path) => path === defaultLocalePrefix || path.startsWith(`${defaultLocalePrefix}/`),
      ),
      `${label}: the default locale is served unprefixed`,
    ).toEqual([]);
  }
});

test('variant ids are unique and no variant path repeats a canonical page path', () => {
  const trailing: RouteEntry[] = [
    { path: '/trail/', filePath: 'trail/index.tsx', type: 'page', varName: 'pageTrail' },
  ];
  const descriptors = [
    localized(),
    buildEntryDescriptor(pageRoutes, { i18n: { locales: ['fr', 'en'], defaultLocale: 'fr' } }),
    localized([...pageRoutes, ...apiRoutes, ...trailing]),
    // A non-default locale declared twice is one locale: a second copy would
    // emit duplicate route identities, which the routing core refuses.
    buildEntryDescriptor(pageRoutes, {
      i18n: { locales: ['en', 'zh', 'zh'], defaultLocale: 'en' },
    }),
  ];
  for (const desc of descriptors) {
    const variants = pageUrlVariants(desc);
    const ids = variants.map((variant) => variant.id);
    const paths = variants.map((variant) => variant.path);
    const canonicalPaths = desc.pageRoutes.map((route) => route.path);
    expect(ids, 'variant ids are unique').toEqual([...new Set(ids)]);
    expect(paths, 'variant paths are unique').toEqual([...new Set(paths)]);
    expect(
      paths.filter((path) => canonicalPaths.includes(path)),
      'no canonical path',
    ).toEqual([]);
    expect(
      variants.filter((variant) => !canonicalPaths.includes(variant.canonicalPath)),
      'every canonicalPath is a declared page route',
    ).toEqual([]);
  }
});

// ─── Unit: the generated entry — one strict table ──────────────────────────

test('the strict table holds exactly the canonical records followed by one GET-only line per variant', () => {
  // dev/SSR entry: API records, canonical pages (no /404 — the dev entry hands
  // direct requests to the styled terminal), then every variant.
  expect(routeRecordLines(mixedEntry())).toEqual([
    API_SPREAD_LINE,
    ...CANONICAL_PAGE_LINES,
    ...TWO_LOCALE_VARIANT_LINES,
  ]);
  // SSG entry: the /404 canonical record is a canonical record too, so the
  // variants still come last.
  expect(
    routeRecordLines(renderEntry(buildEntryDescriptor(pageRoutes, { i18n: I18N, ssg: true }))),
  ).toEqual([...CANONICAL_PAGE_LINES, NOT_FOUND_RECORD_LINE, ...TWO_LOCALE_VARIANT_LINES]);
  // Single-locale entry: the slash twins without any locale copy.
  expect(routeRecordLines(renderEntry(buildEntryDescriptor(pageRoutes)))).toEqual([
    ...CANONICAL_PAGE_LINES,
    ...SINGLE_LOCALE_VARIANT_LINES,
  ]);
});

test('every canonical record of the two-locale entry precedes every variant record', () => {
  const lines = routeRecordLines(mixedEntry());
  const canonicalLines = [API_SPREAD_LINE, ...CANONICAL_PAGE_LINES];
  for (const line of [...canonicalLines, ...TWO_LOCALE_VARIANT_LINES]) {
    expect(lines.includes(line), `record line inside __routeRecords: ${line}`).toBe(true);
  }
  const lastCanonical = Math.max(...canonicalLines.map((line) => lines.indexOf(line)));
  const firstVariant = Math.min(...TWO_LOCALE_VARIANT_LINES.map((line) => lines.indexOf(line)));
  expect(lastCanonical, 'the last canonical record precedes the first variant record').toBeLessThan(
    firstVariant,
  );
});

test('the entry registers the strict table alone: one app.route line, no third argument, no alias middleware', () => {
  const entries: Record<string, string> = {
    dev: mixedEntry(),
    ssg: renderEntry(buildEntryDescriptor(pageRoutes, { i18n: I18N, ssg: true })),
    'single-locale': renderEntry(buildEntryDescriptor(pageRoutes)),
    // Without page routes the table has no variant at all.
    'api-only': renderEntry(buildEntryDescriptor(apiRoutes, { i18n: I18N })),
  };
  for (const [kind, code] of Object.entries(entries)) {
    expect(occurrences(code, 'app.route('), `${kind}: exactly one route layer`).toEqual(1);
    expect(
      occurrences(
        code,
        'app.route(__routeRecords, { methodNotAllowed: __methodNotAllowed, csrfForRoute:',
      ),
      `${kind}: the no-fallback registration line`,
    ).toEqual(1);
    expect(
      code.includes('app.route(__routeRecords, { methodNotAllowed: __methodNotAllowed },'),
      `${kind}: no third argument`,
    ).toEqual(false);
    for (const retired of RETIRED_ENTRY_TOKENS) {
      expect(code.includes(retired), `${kind}: no \`${retired}\``).toEqual(false);
    }
  }
});

test('the canonical page, API and 404 records are unchanged by the single table', () => {
  const code = mixedEntry();
  expect(code).toContain('id: "api/probe.ts", path: "/api/probe", handlers:');
  expect(code).toContain('id: "api/probe-slash.ts", path: "/api/probe/", handlers:');
  expect(code).toContain(
    '{ id: "docs/index.tsx", path: "/docs", handlers: __pageHandlers["/docs"] }',
  );
  // The dev entry hands direct /404 requests to the styled terminal.
  expect(code.includes('{ id: "404.tsx", path: "/404", handlers:')).toEqual(false);
  expect(code).toContain('app.notFound(');
  expect(code).toContain('__renderLayout(__content, "/404", { locale: __pageContext.locale,');
  const ssg = renderEntry(buildEntryDescriptor(pageRoutes, { i18n: I18N, ssg: true }));
  expect(ssg).toContain(NOT_FOUND_RECORD_LINE);
  expect(ssg).not.toContain('path: "/zh/404", handlers:');
  expect(NOT_FOUND_ROUTE_PATH).toEqual('/404');
});

test('localeRouteAliases is retired: pageUrlVariants is the only page URL variant vocabulary', () => {
  expect('localeRouteAliases' in pageUrlForms, 'the two-table alias export is gone').toEqual(false);
});

/**
 * Dev/build URL-set parity: trailing slashes and i18n locale prefixes.
 *
 * The built site's URL set is the emitted document tree: one document per page
 * route at its canonical path, one prefixed copy per non-default locale
 * (`expandI18nLocales`), and `staticFileCandidates` answers each document at
 * both its clean-URL spelling and its trailing-slash spelling. The dev server
 * used to resolve a narrower set — only canonical, exactly-spelled paths — so
 * `/docs/`, `/zh` and `/zh/docs/` answered 404 in dev while the built site
 * served them. These tests would have caught that:
 *
 *   - unit: the page URL count the startup line reports, the ONE strict route
 *     table the generated request-time route layer registers (every page URL
 *     variant as a GET-only record after the canonical records — the owner
 *     ruling that deleted the second alias table), and the canonical records
 *     that deletion must leave unchanged;
 *   - integration: a real dev server over a two-locale fixture, probing both
 *     spellings of a path, the locale-prefixed forms, and direct and
 *     unmatched URLs for the styled 404 document, along with API and action
 *     requests that must keep their original paths.
 *
 * The variant list itself (`pageUrlVariants`) is pinned in
 * page-url-variants-single-table.test.ts.
 *
 * The fixture lives under __test_fixtures__ (gitignored) and is written per
 * run.
 */

import { createServer as createHttpServer } from 'node:http';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import type { ViteDevServer } from 'vite';
import type { RouteEntry } from '@openelement/protocol/framework';
import { openElement } from '../src/vite/app-vite.ts';
import { buildEntryDescriptor } from '../src/vite/internal/ssg/entry-descriptor.ts';
import { renderEntry } from '../src/vite/internal/ssg/entry-orchestrator.ts';
import { pageUrlCount } from '../src/vite/internal/ssg/page-url-forms.ts';

// ─── Shared fixture data (unit) ────────────────────────────────────────────

/** The canonical page URL set: root, nested route, dynamic route, 404 page. */
const pageRoutes: RouteEntry[] = [
  { path: '/', filePath: 'index.tsx', type: 'page', varName: 'pageIndex' },
  { path: '/docs', filePath: 'docs/index.tsx', type: 'page', varName: 'pageDocs' },
  { path: '/blog/:slug', filePath: 'blog/[slug].tsx', type: 'page', varName: 'pageBlog' },
  { path: '/404', filePath: '404.tsx', type: 'page', varName: 'page404' },
];

const I18N = { locales: ['en', 'zh'], defaultLocale: 'en' };

function localizedDescriptor() {
  return buildEntryDescriptor(pageRoutes, { i18n: I18N });
}

const apiRoutes: RouteEntry[] = [
  { path: '/api/probe', filePath: 'api/probe.ts', type: 'api', varName: 'apiProbe' },
  { path: '/api/probe/', filePath: 'api/probe-slash.ts', type: 'api', varName: 'apiProbeSlash' },
];

/** The mixed two-locale entry: the page set plus the two API routes. */
function mixedEntry(): string {
  return renderEntry(buildEntryDescriptor([...pageRoutes, ...apiRoutes], { i18n: I18N }));
}

/** The text of the entry's `__routeRecords` array literal. */
function strictTableOf(code: string): string {
  return code.split('const __routeRecords = [')[1]!.split('];')[0]!;
}

// ─── Unit: the URL forms the route layer must answer ───────────────────────

test('the page URL count does not expand a route already declared under a locale prefix', () => {
  // expandI18nLocales skips such paths (`locales.includes(pathSegment)`), so
  // the build serves `/zh/docs` from the canonical pass — a locale copy would
  // invent a `/zh/zh/docs` URL the built site does not have. (The variant list
  // of such a route — no locale copy, only the twin — is pinned in
  // page-url-variants-single-table.test.ts.)
  const prefixed: RouteEntry[] = [
    { path: '/zh/docs', filePath: 'zh/docs.tsx', type: 'page', varName: 'pageZhDocs' },
  ];
  const desc = buildEntryDescriptor(prefixed, { i18n: I18N });
  expect(pageUrlCount(desc.pageRoutes, I18N)).toEqual(1);
});

test('the startup page count reports URL forms, not route modules', () => {
  const desc = localizedDescriptor();
  // 4 canonical documents + 4 prefixed copies: the 68/34 ratio the Site build
  // emits, applied to this fixture's route set.
  expect(pageUrlCount(desc.pageRoutes, I18N)).toEqual(8);
  expect(pageUrlCount(desc.pageRoutes, undefined)).toEqual(4);
  expect(pageUrlCount(desc.pageRoutes, { locales: ['en'] })).toEqual(4);
});

test('the page URL variants are GET-only records inside the one strict table', () => {
  const code = mixedEntry();
  const strictTable = strictTableOf(code);
  const strictLines = strictTable.split('\n').map((line) => line.trim());
  // Twins (the other slash spelling) first, then each zh alias immediately
  // followed by its twin — one whole line each, inside `__routeRecords`.
  for (const variant of [
    '{ id: "docs/index.tsx::slash", path: "/docs/", handlers: { GET: __pageHandlers["/docs"].GET } },',
    '{ id: "blog/[slug].tsx::slash", path: "/blog/:slug/", handlers: { GET: __pageHandlers["/blog/:slug"].GET } },',
    '{ id: "index.tsx::locale:zh", path: "/zh", handlers: { GET: __pageHandlers["/"].GET } },',
    '{ id: "index.tsx::locale:zh::slash", path: "/zh/", handlers: { GET: __pageHandlers["/"].GET } },',
    '{ id: "docs/index.tsx::locale:zh", path: "/zh/docs", handlers: { GET: __pageHandlers["/docs"].GET } },',
    '{ id: "docs/index.tsx::locale:zh::slash", path: "/zh/docs/", handlers: { GET: __pageHandlers["/docs"].GET } },',
    '{ id: "blog/[slug].tsx::locale:zh", path: "/zh/blog/:slug", handlers: { GET: __pageHandlers["/blog/:slug"].GET } },',
    '{ id: "blog/[slug].tsx::locale:zh::slash", path: "/zh/blog/:slug/", handlers: { GET: __pageHandlers["/blog/:slug"].GET } },',
  ]) {
    expect(strictLines, `variant record inside __routeRecords: ${variant}`).toContain(variant);
  }
  // An alias carries the canonical page's GET handler only — never its full
  // handler table, which would let the page action run at the alias.
  expect(strictTable).not.toContain('path: "/zh/docs", handlers: __pageHandlers[');
  // One strict table, registered with no fallback: no third argument.
  expect(code.split('app.route(').length - 1, 'exactly one route layer').toEqual(1);
  expect(code).toContain('app.route(__routeRecords, { methodNotAllowed: __methodNotAllowed });');
  expect(code).not.toContain('app.route(__routeRecords, { methodNotAllowed: __methodNotAllowed },');
});

test('the entry registers the strict table alone, with no alias fallback', () => {
  const singleLocale = renderEntry(buildEntryDescriptor(pageRoutes));
  const entries = {
    dev: mixedEntry(),
    ssg: renderEntry(buildEntryDescriptor(pageRoutes, { i18n: I18N, ssg: true })),
    'single-locale': singleLocale,
  };
  for (const [kind, entry] of Object.entries(entries)) {
    for (const retired of [
      '__pageUrlMiddleware',
      '__createRouteMiddleware',
      '@openelement/router/http',
      'trailingSlash',
      'request.method === "GET" || request.method === "HEAD" ?',
    ]) {
      expect(entry.includes(retired), `${kind} entry no longer carries ${retired}`).toEqual(false);
    }
  }
  // A single-locale entry keeps the page slash spelling through the twins in
  // the same strict table, without any locale copy.
  const singleTable = strictTableOf(singleLocale);
  expect(singleTable).toContain(
    '{ id: "docs/index.tsx::slash", path: "/docs/", handlers: { GET: __pageHandlers["/docs"].GET } },',
  );
  expect(singleTable).toContain(
    '{ id: "blog/[slug].tsx::slash", path: "/blog/:slug/", handlers: { GET: __pageHandlers["/blog/:slug"].GET } },',
  );
});

test('the canonical page, API and 404 records are unchanged by the single table', () => {
  const code = mixedEntry();
  const strictTable = strictTableOf(code);
  expect(strictTable).toContain('...__apiRouteRecords');
  expect(strictTable).toContain('path: "/docs", handlers: __pageHandlers["/docs"]');
  expect(code).toContain('id: "api/probe.ts", path: "/api/probe", handlers:');
  expect(code).toContain('id: "api/probe-slash.ts", path: "/api/probe/", handlers:');
  expect(code.includes('"/zh/404"'), 'the error document is not a page record').toEqual(false);
  expect(code).not.toContain('{ id: "404.tsx", path: "/404", handlers:');
  expect(code).toContain('app.notFound(');
  expect(code).toContain('__renderLayout(__content, "/404", { locale: __pageContext.locale,');
  const ssg = renderEntry(buildEntryDescriptor(pageRoutes, { i18n: I18N, ssg: true }));
  expect(ssg).toContain('{ id: "404.tsx", path: "/404", handlers: __pageHandlers["/404"] }');
  expect(ssg).not.toContain('path: "/zh/404", handlers:');
  expect(code.includes('"/en/docs"'), 'the default locale is unprefixed').toEqual(false);
  // A single-locale entry carries no locale copy.
  const singleLocale = renderEntry(buildEntryDescriptor(pageRoutes));
  expect(singleLocale.includes('::locale:')).toEqual(false);
});

// ─── Integration: a real dev server over a two-locale fixture ──────────────

const FIXTURE_DIR = join(import.meta.dirname!, '../__test_fixtures__/dev-url-parity');

const HOME_ROUTE = `import { definePage } from '@openelement/router';

export function HomePage() {
  return <main id='probe-home'>home</main>;
}

export default definePage(HomePage, { head: { title: 'url parity home' } });
`;

const DOCS_ROUTE = `import { definePage, fail } from '@openelement/router';

export function DocsPage() {
  return <main id='probe-docs'>docs</main>;
}

export function action() {
  return fail(422, { message: 'probe-docs-action' });
}

export default definePage(DocsPage, { head: { title: 'url parity docs' } });
`;

const API_ROUTE = `export default {
  GET: () => new Response('probe-api-get'),
  POST: () => new Response('probe-api-post'),
};
`;

const NOT_FOUND_ROUTE = `import { definePage } from '@openelement/router';

export function NotFoundPage() {
  return <main id='probe-404'>not found</main>;
}

export default definePage(NotFoundPage, { head: { title: 'url parity 404' } });
`;

const LAYOUT = `import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'app-layout',
  properties: {
    locale: { default: '' },
    homeHref: { default: '' },
  },
});

export default function Layout(props: { locale: string; homeHref: string }) {
  return (
    <div data-layout-locale={props.locale}>
      <a id='layout-home' href={props.homeHref}>Home</a>
      <slot></slot>
    </div>
  );
}
`;

/** Write the fixture app; idempotent so a re-run reuses the same tree. */
function writeFixture(): void {
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
  for (const dir of ['app/routes/docs', 'app/routes/api', 'node_modules/@openelement']) {
    mkdirSync(join(FIXTURE_DIR, dir), { recursive: true });
  }
  writeFileSync(join(FIXTURE_DIR, 'app/routes/index.tsx'), HOME_ROUTE, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/routes/docs/index.tsx'), DOCS_ROUTE, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/routes/api/probe.ts'), API_ROUTE, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/routes/404.tsx'), NOT_FOUND_ROUTE, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/layout.tsx'), LAYOUT, 'utf8');
  writeFileSync(
    join(FIXTURE_DIR, 'package.json'),
    JSON.stringify({ name: 'dev-url-parity-fixture', private: true, type: 'module' }),
    'utf8',
  );
  // The generated entry imports `@openelement/router` by package name; the
  // fixture sits inside the router package, so it needs its own resolution
  // edge to it (every fixture under __test_fixtures__ carries this symlink).
  symlinkSync('../../../..', join(FIXTURE_DIR, 'node_modules/@openelement/router'), 'dir');
}

interface DevHandle {
  base: string;
  server: ViteDevServer;
  close: () => Promise<void>;
}

/** Boot a real dev server over the fixture, loopback-only (the parity harness). */
async function bootDev(): Promise<DevHandle> {
  const { createServer } = await import('vite');
  const previousCwd = process.cwd();
  process.chdir(FIXTURE_DIR);
  // Vite derives `import.meta.env.DEV` from NODE_ENV at config resolution; an
  // ambient production value would serve the PROD branches of the generated
  // entry and make every probe meaningless.
  const ambientNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  let server: ViteDevServer;
  try {
    server = await createServer({
      root: FIXTURE_DIR,
      logLevel: 'silent',
      configFile: false,
      // The generated entry compiles .tsx route modules, so the dev pipeline
      // must lower JSX the same way an app's vite.config does.
      oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
      server: { middlewareMode: true, ws: false },
      plugins: openElement({
        routesDir: 'app/routes',
        islandsDir: 'app/islands',
        i18n: I18N,
      }),
    });
  } catch (error) {
    process.chdir(previousCwd);
    throw error;
  } finally {
    if (ambientNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = ambientNodeEnv;
  }
  const httpServer = createHttpServer((request, response) => {
    server.middlewares(request, response, () => {
      response.statusCode = 404;
      response.end('not found');
    });
  });
  const restoreCwd = (): void => process.chdir(previousCwd);
  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', () => {
      restoreCwd();
      reject(new Error('dev server did not bind'));
    });
    httpServer.listen(0, '127.0.0.1', resolve);
  });
  const address = httpServer.address();
  if (address === null || typeof address !== 'object') {
    restoreCwd();
    throw new Error('dev server did not bind');
  }
  return {
    base: `http://127.0.0.1:${address.port}`,
    server,
    close: async () => {
      try {
        await new Promise<void>((resolve, reject) => {
          httpServer.close((error) => (error ? reject(error) : resolve()));
        });
      } finally {
        await server.close();
        restoreCwd();
      }
    },
  };
}

interface Probe {
  status: number;
  body: string;
  /** The response's media type: a HEAD answer must keep its GET's. */
  contentType: string | null;
}

async function get(handle: DevHandle, path: string): Promise<Probe> {
  const response = await fetch(`${handle.base}${path}`);
  return {
    status: response.status,
    body: await response.text(),
    contentType: response.headers.get('content-type'),
  };
}

let handle: DevHandle | undefined;

beforeAll(() => {
  writeFixture();
});

afterAll(async () => {
  if (handle) await handle.close();
  handle = undefined;
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
});

test('dev resolves the same page URL set the build emits', async () => {
  // The startup data line must report the URL forms the route layer answers
  // (3 page routes × 2 locales), not the canonical route-module count. boot
  // and one request (buildStart runs lazily in a middleware-mode server) are
  // inside the capture window so the line is observed wherever it fires.
  const logLines: string[] = [];
  const consoleInfo = vi.spyOn(console, 'info').mockImplementation((...args: unknown[]) => {
    logLines.push(args.map(String).join(' '));
  });
  try {
    handle = await bootDev();
    await get(handle, '/');
  } finally {
    consoleInfo.mockRestore();
  }
  expect(
    logLines.filter((line) => line.includes('Routes: 6 page(s)')),
    `startup line reports the URL-form count; captured: ${logLines.join(' | ')}`,
  ).toHaveLength(1);

  // Trailing slash: the static dispatch answers both spellings of every
  // document, so dev must also render the same page for both forms.
  const docs = await get(handle, '/docs');
  const docsSlash = await get(handle, '/docs/');
  expect(docs.status, 'GET /docs').toEqual(200);
  expect(docsSlash.status, 'GET /docs/ (trailing slash)').toEqual(200);
  expect(docs.body).toContain('probe-docs');
  expect(docsSlash.body).toEqual(docs.body);

  // Locale prefix: the build writes /zh/index.html and /zh/docs/index.html;
  // the alias answers them with the canonical page rendered for locale `zh`.
  const zhRoot = await get(handle, '/zh');
  const zhRootSlash = await get(handle, '/zh/');
  expect(zhRoot.status, 'GET /zh').toEqual(200);
  expect(zhRootSlash.status, 'GET /zh/').toEqual(200);
  expect(zhRoot.body).toContain('probe-home');
  expect(zhRoot.body).toContain('<html lang="zh"');

  const zhDocs = await get(handle, '/zh/docs');
  const zhDocsSlash = await get(handle, '/zh/docs/');
  expect(zhDocs.status, 'GET /zh/docs').toEqual(200);
  expect(zhDocsSlash.status, 'GET /zh/docs/').toEqual(200);
  expect(zhDocs.body).toContain('probe-docs');
  expect(zhDocs.body).toContain('<html lang="zh"');
  expect(zhDocsSlash.body).toEqual(zhDocs.body);
  // The locale alias is a GET-only record: HEAD is answered through the GET
  // handler and the one HEAD disposal — same status and content type, no body.
  const zhDocsHead = await fetch(`${handle.base}/zh/docs`, { method: 'HEAD' });
  expect(zhDocsHead.status, 'HEAD /zh/docs').toEqual(200);
  expect(await zhDocsHead.text(), 'HEAD /zh/docs carries no body').toEqual('');
  expect(
    zhDocsHead.headers.get('content-type'),
    'HEAD /zh/docs keeps the GET content type',
  ).toEqual(zhDocs.contentType);
  for (const path of ['/docs/', '/zh/docs/']) {
    const head = await fetch(`${handle.base}${path}`, { method: 'HEAD' });
    expect(head.status, `HEAD ${path}`).toEqual(200);
    expect(await head.text()).toEqual('');
  }
  // The default locale stays unprefixed, exactly as the build emits it.
  expect(docs.body).toContain('<html lang="en"');
  expect((await get(handle, '/en/docs')).status, 'GET /en/docs').toEqual(404);

  // Both direct and unmatched paths have the status and locale of the
  // styled error document the static dispatch serves.
  for (const [locale, prefix] of [
    ['en', ''],
    ['zh', '/zh'],
  ]) {
    for (const suffix of ['/404', '/404/', '/404.html', '/definitely-not-a-page']) {
      const path = prefix + suffix;
      const response = await get(handle, path);
      expect(response.status, `GET ${path}`).toEqual(404);
      expect(response.body, `GET ${path} renders the 404 page`).toContain('probe-404');
      expect(response.body, `GET ${path} selects the request locale`).toContain(
        `<html lang="${locale}"`,
      );
      expect(response.body, `GET ${path} localizes shared layout`).toContain(
        `data-layout-locale="${locale}"`,
      );
      expect(response.body, `GET ${path} localizes the layout's home link`).toContain(
        `id="layout-home" href="${prefix || '/'}"`,
      );
    }
  }
});

test('dev keeps API methods and page actions on their exact paths', async () => {
  handle ??= await bootDev();
  const origin = handle.base;
  for (const [method, body] of [
    ['GET', 'probe-api-get'],
    ['POST', 'probe-api-post'],
  ]) {
    const exact = await fetch(`${origin}/api/probe`, { method });
    expect(exact.status, `${method} /api/probe`).toEqual(200);
    expect(await exact.text()).toEqual(body);
    for (const path of ['/api/probe/', '/zh/api/probe', '/zh/api/probe/']) {
      const response = await fetch(`${origin}${path}`, { method });
      expect(response.status, `${method} ${path}`).toEqual(404);
      expect(await response.text()).toContain('probe-404');
    }
  }

  const methodMismatch = await fetch(`${origin}/api/probe`, { method: 'PATCH' });
  expect(methodMismatch.status).toEqual(405);
  expect(methodMismatch.headers.get('allow')).toEqual('GET, HEAD, POST');

  const action = (path: string) =>
    fetch(`${origin}${path}`, {
      method: 'POST',
      headers: { 'x-openelement-action': 'true' },
      body: new URLSearchParams({ value: 'probe' }),
    });
  const canonicalAction = await action('/docs');
  expect(canonicalAction.status).toEqual(422);
  expect(await canonicalAction.text()).toContain('probe-docs-action');
  // A variant spelling (the other slash spelling, the locale prefix) never
  // runs the action: the single strict table answers it 405 — the test below.
});

test('dev answers non-GET/HEAD requests at a page variant spelling with 405, not the 404 terminal', async () => {
  handle ??= await bootDev();
  const origin = handle.base;
  // Owner ruling (single strict table): a page variant is an ordinary
  // GET-only record, so a method it does not serve is answered by the route
  // layer's 405 responder. The retired alias table was consulted for GET/HEAD
  // only, so these requests used to fall through to the 404 terminal (404 +
  // the styled 404 page).
  const requests: Array<[string, RequestInit]> = [
    ['POST', { method: 'POST' }],
    [
      'POST (action)',
      {
        method: 'POST',
        headers: { 'x-openelement-action': 'true' },
        body: new URLSearchParams({ value: 'probe' }),
      },
    ],
    ['PATCH', { method: 'PATCH' }],
    ['PUT', { method: 'PUT' }],
    ['DELETE', { method: 'DELETE' }],
  ];
  const observed: Array<{ label: string; status: number; allow: string | null; body: string }> = [];
  for (const path of ['/docs/', '/zh/docs', '/zh/docs/']) {
    for (const [label, init] of requests) {
      const response = await fetch(`${origin}${path}`, init);
      observed.push({
        label: `${label} ${path}`,
        status: response.status,
        allow: response.headers.get('allow'),
        body: await response.text(),
      });
    }
  }
  expect(observed.map((row) => [row.label, row.status])).toEqual([
    ['POST /docs/', 405],
    ['POST (action) /docs/', 405],
    ['PATCH /docs/', 405],
    ['PUT /docs/', 405],
    ['DELETE /docs/', 405],
    ['POST /zh/docs', 405],
    ['POST (action) /zh/docs', 405],
    ['PATCH /zh/docs', 405],
    ['PUT /zh/docs', 405],
    ['DELETE /zh/docs', 405],
    ['POST /zh/docs/', 405],
    ['POST (action) /zh/docs/', 405],
    ['PATCH /zh/docs/', 405],
    ['PUT /zh/docs/', 405],
    ['DELETE /zh/docs/', 405],
  ]);
  for (const row of observed) {
    expect(row.allow, `${row.label} Allow`).toEqual('GET, HEAD');
    expect(row.body, `${row.label} body`).toContain('Method Not Allowed');
    expect(row.body, `${row.label}: the page action must not run`).not.toContain(
      'probe-docs-action',
    );
    expect(row.body, `${row.label}: not the styled 404 page`).not.toContain('probe-404');
  }
});

test('dev leaves OPTIONS at a page variant spelling to the CORS middleware, ahead of the route layer', async () => {
  handle ??= await bootDev();
  const origin = handle.base;
  // The generated entry registers the CORS middleware ahead of the route
  // layer, and it answers every OPTIONS with 204. OPTIONS is therefore the one
  // method of the family above that the strict table never sees: no `Allow`
  // header and no 405, with or without the page variant records.
  for (const path of ['/docs/', '/zh/docs', '/zh/docs/']) {
    const response = await fetch(`${origin}${path}`, { method: 'OPTIONS' });
    expect(response.status, `OPTIONS ${path}`).toEqual(204);
    expect(
      response.headers.get('allow'),
      `OPTIONS ${path} is not answered by the route layer`,
    ).toEqual(null);
    expect(await response.text(), `OPTIONS ${path} carries no body`).toEqual('');
  }
});

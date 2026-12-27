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
 *     requests that must keep their original paths. The same server exercises
 *     method rejection, bodyless HEAD responses, scoped middleware and a
 *     response that streams before its producer finishes.
 *
 * The variant list itself (`pageUrlVariants`) is pinned in
 * page-url-variants-single-table.test.ts.
 *
 * The fixture lives under __test_fixtures__ (gitignored) and is written per
 * run.
 */

import { expect, test, vi } from 'vitest';
import { I18N, useLocalizedDevApp, type ServerHandle } from './request-time-parity-testlib.ts';
import type { RouteEntry } from '@openelement/protocol/framework';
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
  expect(code).toContain(
    'app.route(__routeRecords, { methodNotAllowed: __methodNotAllowed, csrfForRoute:',
  );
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

const API_ROUTE = `export default {
  GET: () => new Response('probe-api-get'),
  POST: () => new Response('probe-api-post'),
};
`;

/** `api/post-only.ts`: POST is its only method, so every other method is a 405. */
const POST_ONLY_ROUTE = `export default {
  POST: () => new Response('posted-only'),
};
`;

/**
 * `api/stream.ts`: GET answers a stream that parks between its two chunks on
 * a module-level promise; POST resolves that promise. One module instance
 * serves both requests in dev, which is what makes the release a request.
 */
const STREAM_ROUTE = `let release = () => {};
const gate = new Promise((resolve) => {
  release = resolve;
});

export default {
  GET() {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        controller.enqueue(encoder.encode('chunk-1;'));
        await gate;
        controller.enqueue(encoder.encode('chunk-2'));
        controller.close();
      },
    });
    return new Response(stream, { headers: { 'content-type': 'text/plain' } });
  },
  POST() {
    release();
    return new Response('released');
  },
};
`;

/** `api/_middleware.ts`: the nested scope middleware — it tags every answer under `/api`. */
const API_MIDDLEWARE = `export default async (request, next) => {
  const response = await next();
  response.headers.set('x-scope', 'api');
  return response;
};
`;

const bootDev = useLocalizedDevApp('dev-url-parity', {
  'probe.ts': API_ROUTE,
  'post-only.ts': POST_ONLY_ROUTE,
  'stream.ts': STREAM_ROUTE,
  '_middleware.ts': API_MIDDLEWARE,
});

interface Probe {
  status: number;
  body: string;
  /** The response's media type: a HEAD answer must keep its GET's. */
  contentType: string | null;
}

async function get(handle: ServerHandle, path: string): Promise<Probe> {
  const response = await fetch(`${handle.base}${path}`);
  return {
    status: response.status,
    body: await response.text(),
    contentType: response.headers.get('content-type'),
  };
}

test('dev resolves the same page URL set the build emits', async () => {
  // The startup data line must report the URL forms the route layer answers
  // (3 page routes × 2 locales), not the canonical route-module count. boot
  // and one request (buildStart runs lazily in a middleware-mode server) are
  // inside the capture window so the line is observed wherever it fires.
  let handle: ServerHandle;
  const logLines: string[] = [];
  const consoleInfo = vi.spyOn(console, 'info').mockImplementation((...args: unknown[]) => {
    logLines.push(args.map(String).join(' '));
  });
  try {
    handle = await bootDev();
    const home = await fetch(handle.base);
    expect(home.status).toBe(200);
    expect(home.headers.get('x-scope')).toBeNull();
    await home.text();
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
      if (suffix === '/definitely-not-a-page') {
        const head = await fetch(`${handle.base}${path}`, { method: 'HEAD' });
        expect(head.status, `HEAD ${path}`).toBe(404);
        expect(await head.text(), `HEAD ${path} carries no body`).toBe('');
        expect(head.headers.get('content-type')).toBe(response.contentType);
      }
      expect(response.body, `GET ${path} localizes the layout's home link`).toContain(
        `id="layout-home" href="${prefix || '/'}"`,
      );
    }
  }
});

test('dev keeps API methods and page actions on their exact paths', async () => {
  const handle = await bootDev();
  const origin = handle.base;
  for (const [method, body] of [
    ['GET', 'probe-api-get'],
    ['POST', 'probe-api-post'],
  ]) {
    const exact = await fetch(`${origin}/api/probe`, { method, headers: { origin } });
    expect(exact.status, `${method} /api/probe`).toEqual(200);
    expect(exact.headers.get('x-scope')).toBe('api');
    expect(await exact.text()).toEqual(body);
    for (const path of ['/api/probe/', '/zh/api/probe', '/zh/api/probe/']) {
      const response = await fetch(`${origin}${path}`, { method, headers: { origin } });
      expect(response.status, `${method} ${path}`).toEqual(404);
      expect(await response.text()).toContain('probe-404');
    }
  }

  const methodMismatch = await fetch(`${origin}/api/probe`, { method: 'PATCH' });
  expect(methodMismatch.status).toEqual(405);
  expect(methodMismatch.headers.get('allow')).toEqual('GET, HEAD, POST');
  expect(methodMismatch.headers.get('cache-control')).toBe('no-store');
  expect(methodMismatch.headers.get('vary')).toBe('x-openelement-action, Origin');
  expect(methodMismatch.headers.get('content-type')).toBe('text/plain; charset=UTF-8');
  expect(await methodMismatch.text()).toBe('Method Not Allowed');

  const rejected = await fetch(`${origin}/api/post-only`, { method: 'HEAD' });
  expect(rejected.status).toBe(405);
  expect(rejected.headers.get('allow')).toBe('POST');
  expect(await rejected.text()).toBe('');

  const action = (path: string) =>
    fetch(`${origin}${path}`, {
      method: 'POST',
      headers: { 'x-openelement-action': 'true', origin },
      body: new URLSearchParams({ value: 'probe' }),
    });
  const canonicalAction = await action('/docs');
  expect(canonicalAction.status).toEqual(422);
  expect(await canonicalAction.text()).toContain('probe-docs-action');
  // A variant spelling (the other slash spelling, the locale prefix) never
  // runs the action: the single strict table answers it 405 — the test below.
});

test('dev answers non-GET/HEAD requests at a page variant spelling with 405, not the 404 terminal', async () => {
  const handle = await bootDev();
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
        headers: { 'x-openelement-action': 'true', origin },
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
  const handle = await bootDev();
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

/** The deadline every bounded read races against: a buffering pipeline fails here. */
const DEADLINE_MS = 2000;

/** What `within()` resolves with when the promise outran its deadline. */
const TIMED_OUT = Symbol('timed out');

/** Race a promise against a deadline — the sentinel instead of a hang. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<typeof TIMED_OUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMED_OUT), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** One bounded read of a stream: its text, '' once the stream is done, a throw on a stall. */
async function nextChunk(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> {
  const chunk = await within(reader.read(), DEADLINE_MS);
  if (chunk === TIMED_OUT) throw new Error(`the stream delivered no chunk within ${DEADLINE_MS}ms`);
  return chunk.done ? '' : new TextDecoder().decode(chunk.value);
}

test('a streamed body reaches the client progressively through the dev server', async () => {
  const handle = await bootDev();
  const base = handle.base;
  // Unparks the producer — at most once, whichever path asks for it.
  let released = false;
  const release = async (): Promise<void> => {
    if (released) return;
    released = true;
    const response = await fetch(`${base}/api/stream`, {
      method: 'POST',
      headers: { origin: base },
      signal: AbortSignal.timeout(DEADLINE_MS),
    });
    expect(await response.text()).toBe('released');
  };
  try {
    // Before the release: the answer is already on the wire — a buffered
    // pipeline keeps the client waiting for the whole body.
    const response = await within(fetch(`${base}/api/stream`), DEADLINE_MS);
    if (response === TIMED_OUT) {
      throw new Error('the dev server sent no response within the deadline: buffered');
    }
    if (response.body === null) throw new Error('the streamed answer carries no body');
    const reader = response.body.getReader();
    // Before the release: the first chunk is already on the wire.
    expect(await nextChunk(reader), 'the first chunk, read before the release').toBe('chunk-1;');
    await release();
    // After the release: the rest arrives, and the whole body is both chunks.
    let whole = 'chunk-1;';
    for (let chunk = await nextChunk(reader); chunk !== ''; chunk = await nextChunk(reader)) {
      whole += chunk;
    }
    expect(whole).toBe('chunk-1;chunk-2');
  } finally {
    // Whatever happened above — a deadline that tripped before the release
    // included — the producer must not stay parked: a request left in flight
    // holds its connection open.
    await release();
  }
});

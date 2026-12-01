/**
 * Request-time server entry wiring and SSG route-record/middleware discovery.
 *
 * Split from `ssg-render.test.ts` (Alpha18 wave 3b): the tests are moved
 * verbatim (their names are unchanged, so the registered ids are unchanged);
 * the mock bundle/options live in `ssg-render-testlib.ts`.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { ssgRender } from '../src/vite/internal/ssg/index.ts';
import { createWinterCgApp } from '../src/vite/internal/server-runtime/wintercg.ts';
import { createMockBundle, pathExists } from './ssg-render-testlib.ts';

test('request-time server entry serves the SSR bundle at request time', async () => {
  const { renderRequestTimeServerModule } = await import('../src/vite/internal/ssg/ssg-helpers.ts');
  const { join } = await import('node:path');
  const { pathToFileURL } = await import('node:url');

  const dir = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    // A minimal stand-in for the built SSR bundle: one request-time route
    // whose output depends on the live request (unlike a prerendered page).
    // The stand-in is hono-free WinterCG — the shape the generated entry
    // ships since #1560. The openElementHandler named export mirrors the
    // real entry's handler contract (#858), and __setRequestTimeClientScript
    // mirrors the render-time client-script embedding the generated
    // index.js wires up.
    await writeFile(
      join(dir, 'entry.js'),
      `let __clientSrc = null;
export function __setRequestTimeClientScript(src) { __clientSrc = src || null; }
const page = (request) => new Response(
  '<h1>live ' + new URL(request.url).searchParams.get('x') + '</h1>' +
  (__clientSrc ? '<script type="module" src="' + __clientSrc + '"></script>' : ''),
  { headers: { 'Content-Type': 'text/html; charset=UTF-8' } },
);
export const openElementHandler = (request, context = {}) => page(request, context);
export default { fetch: (request, env, platform) => openElementHandler(request, { env, platform }) };
`,
    );
    await writeFile(join(dir, 'index.js'), renderRequestTimeServerModule());
    await writeFile(
      join(dir, 'client-assets.js'),
      `export const clientAssets = { entry: '', islands: {}, shared: [] };\n`,
    );

    const mod = (await import(pathToFileURL(join(dir, 'index.js')).href)) as {
      default: (event: { req: Request }) => Promise<Response>;
    };
    const response = await mod.default({ req: new Request('http://localhost/live?x=42') });
    expect(response.status).toEqual(200);
    const html = await response.text();
    expect(html.includes('live 42')).toBeTruthy();
    expect(!html.includes('type="module"'), 'no client script when none was recorded').toBeTruthy();
  } finally {
    await rm(dir, { recursive: true }).catch(() => {});
  }
});

test('request-time server entry wires the island client script into the entry render', async () => {
  const { renderRequestTimeServerModule } = await import('../src/vite/internal/ssg/ssg-helpers.ts');
  const { join } = await import('node:path');
  const { pathToFileURL } = await import('node:url');

  const dir = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    // The temp fixture stands in for the built SSR bundle (hono-free
    // WinterCG — see the first request-time entry test).
    await writeFile(
      join(dir, 'entry.js'),
      `let __clientSrc = null;
export function __setRequestTimeClientScript(src) { __clientSrc = src || null; }
const page = (request) => new Response(
  '<html><body><h1>live</h1>' +
  (__clientSrc ? '<script type="module" src="' + __clientSrc + '"></script>' : '') +
  '</body></html>',
  { headers: { 'Content-Type': 'text/html; charset=UTF-8' } },
);
export const openElementHandler = (request, context = {}) => page(request, context);
export default { fetch: (request, env, platform) => openElementHandler(request, { env, platform }) };
`,
    );
    await writeFile(join(dir, 'index.js'), renderRequestTimeServerModule());
    await writeFile(
      join(dir, 'client-assets.js'),
      `export const clientAssets = { entry: '/client/entry-abc123.js', islands: {}, shared: [] };\n`,
    );

    const mod = (await import(pathToFileURL(join(dir, 'index.js')).href + '?with-script')) as {
      default: (event: { req: Request }) => Promise<Response>;
    };
    const response = await mod.default({ req: new Request('http://localhost/live') });
    const html = await response.text();
    expect(
      html.includes('<script type="module" src="/client/entry-abc123.js"></script>'),
      'request-time HTML must carry the island client script like static pages',
    ).toBeTruthy();
  } finally {
    await rm(dir, { recursive: true }).catch(() => {});
  }
});

test('request-time server entry isRequestTimePath admits request-time paths (#556, narrowed #1215)', async () => {
  const { renderRequestTimeServerModule } = await import('../src/vite/internal/ssg/ssg-helpers.ts');
  const { join } = await import('node:path');
  const { pathToFileURL } = await import('node:url');

  const dir = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    // The temp fixture stands in for the built SSR bundle (hono-free
    // WinterCG — see the first request-time entry test).
    await writeFile(
      join(dir, 'entry.js'),
      `export function __setRequestTimeClientScript() {}
export const openElementHandler = () => new Response('ok');
export default { fetch: (request, env, platform) => openElementHandler(request, { env, platform }) };
`,
    );
    await writeFile(
      join(dir, 'index.js'),
      renderRequestTimeServerModule([
        { path: '/item/:id' },
        { path: '/form' },
        { path: '/docs/:path{.+}' },
      ]),
    );
    await writeFile(
      join(dir, 'client-assets.js'),
      `export const clientAssets = { entry: '', islands: {}, shared: [] };\n`,
    );

    const mod = (await import(pathToFileURL(join(dir, 'index.js')).href + '?admission')) as {
      isRequestTimePath: (pathname: string) => boolean;
    };
    // Admission is a boolean predicate — no winner, no params (#1215).
    expect(mod.isRequestTimePath('/form')).toEqual(true);
    expect(mod.isRequestTimePath('/item/42')).toEqual(true);
    // '/item' alone matches no request-time pattern.
    expect(mod.isRequestTimePath('/item')).toEqual(false);
    // Encoded values admit without decoding (params stay canonical).
    expect(mod.isRequestTimePath('/item/hello%20world')).toEqual(true);
    // Catch-all admits across segments.
    expect(mod.isRequestTimePath('/docs/a/b/c')).toEqual(true);
    expect(mod.isRequestTimePath('/nope')).toEqual(false);
    // #823 after #1215: admission never decodes, so a malformed escape cannot
    // throw here — the static layer still answers 400 for non-admitted paths.
    expect(mod.isRequestTimePath('/item/%zz')).toEqual(true);
    // The generated module no longer exports a route winner (#1215).
    expect('matchRequestTimeRoute' in mod).toEqual(false);
  } finally {
    await rm(dir, { recursive: true }).catch(() => {});
  }
});

test('SSG discovers static pages from route records behind the unified HTTP middleware', async () => {
  const { createRouteMiddleware } = await import('@openelement/router/http');
  const root = await mkdtemp(join(tmpdir(), 'oe-record-ssg-'));
  const app = createWinterCgApp();
  let dynamicCalls = 0;
  const html = (body: string) =>
    new Response(body, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } });
  const routeMiddleware = createRouteMiddleware([
    { id: 'index.tsx', path: '/', handlers: { GET: () => html('<main>record home</main>') } },
    {
      id: 'live.tsx',
      path: '/live',
      handlers: {
        GET: () => {
          dynamicCalls++;
          return html('live');
        },
      },
    },
  ]);
  // The route middleware IS the WinterCG shape: it registers directly (#1560).
  app.use('*', routeMiddleware);
  try {
    await ssgRender(
      createMockBundle({
        default: app,
        routeInfo: [
          { path: '/', tagName: 'home-page', isDynamic: false, paramNames: [] },
          {
            path: '/live',
            tagName: 'live-page',
            isDynamic: false,
            paramNames: [],
            rendering: 'dynamic',
          },
        ],
      }),
      { root, outDir: 'dist' },
    );
    expect(await readFile(`${root}/dist/index.html`, 'utf8')).toContain('record home');
    expect(dynamicCalls).toEqual(0);
    expect(await pathExists(`${root}/dist/live/index.html`)).toEqual(false);
  } finally {
    await rm(root, { recursive: true });
  }
});

test('SSG keeps canonical pages discoverable behind exact-path host middleware (#1343)', async () => {
  const { createRouteMiddleware } = await import('@openelement/router/http');
  const root = await mkdtemp(join(tmpdir(), 'oe-mw-ssg-'));
  const app = createWinterCgApp();
  let middlewareCalls = 0;
  // Host middleware on the exact canonical path: preserved as host behavior,
  // but not an SSG-discoverable page entry.
  app.use('/about', (_request, next) => {
    middlewareCalls++;
    return next();
  });
  const html = (body: string) =>
    new Response(body, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } });
  const routeMiddleware = createRouteMiddleware([
    { id: 'index.tsx', path: '/', handlers: { GET: () => html('<main>home</main>') } },
    {
      id: 'about.tsx',
      path: '/about',
      handlers: { GET: () => html('<main>canonical about</main>') },
    },
  ]);
  app.use('*', routeMiddleware);
  try {
    await ssgRender(
      createMockBundle({
        default: app,
        routeInfo: [
          { path: '/', tagName: 'home-page', isDynamic: false, paramNames: [] },
          { path: '/about', tagName: 'about-page', isDynamic: false, paramNames: [] },
        ],
      }),
      { root, outDir: 'dist' },
    );
    expect(await readFile(`${root}/dist/about/index.html`, 'utf8')).toContain('canonical about');
    // Host behavior is preserved: the middleware really ran for the page fetch.
    expect(middlewareCalls > 0, 'host middleware must execute for /about').toBeTruthy();
  } finally {
    await rm(root, { recursive: true });
  }
});

test('SSG keeps canonical pages discoverable behind method-keyed host records (#1343)', async () => {
  const { createRouteMiddleware } = await import('@openelement/router/http');
  const root = await mkdtemp(join(tmpdir(), 'oe-postonly-ssg-'));
  const app = createWinterCgApp();
  // A POST method-keyed record on the canonical path is not a GET page
  // entry, and a method-keyed API record is not a fn-form mount — the
  // canonical page stays discoverable.
  const html = (body: string) =>
    new Response(body, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } });
  const routeMiddleware = createRouteMiddleware([
    { id: 'index.tsx', path: '/', handlers: { GET: () => html('<main>home</main>') } },
    {
      id: 'contact.tsx',
      path: '/contact',
      handlers: { GET: () => html('<main>canonical contact</main>') },
    },
  ]);
  app.use('*', routeMiddleware);
  try {
    await ssgRender(
      createMockBundle({
        default: app,
        routeInfo: [
          { path: '/', tagName: 'home-page', isDynamic: false, paramNames: [] },
          { path: '/contact', tagName: 'contact-page', isDynamic: false, paramNames: [] },
        ],
      }),
      { root, outDir: 'dist' },
    );
    expect(await readFile(`${root}/dist/contact/index.html`, 'utf8')).toContain(
      'canonical contact',
    );
    // The 405 policy still answers through the real dispatcher (the record
    // is GET-only; a POST hits the method-not-allowed responder).
    const posted = await app.request('/contact', { method: 'POST' });
    expect(posted.status).toEqual(405);
  } finally {
    await rm(root, { recursive: true });
  }
});

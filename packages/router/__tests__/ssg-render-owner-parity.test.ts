/**
 * @openelement/router — SSG render-owner parity (audit S3-04)
 *
 * SSG renders static pages through the generated runtime dispatch (`app.fetch`)
 * and dynamic/i18n pages through the generated `renderRoute()` structured
 * owner. Neither owner can absorb the other without changing request-time
 * semantics, so the owners stay split — registered seam:
 * docs/architecture/seams.md, "SSG page render ownership split". What the
 * pipeline decides from their results is ONE contract
 * (`src/vite/internal/ssg/page-artifact.ts`).
 *
 * These tests pin the parity at that seam — same logical page publishes the
 * same bytes; neither owner writes a non-200 artifact; redirect/not-found are
 * route results on both; i18n copies are the structured owner only; only the
 * content type crosses the artifact header seam (`Location` is a 3xx-only
 * classification signal, so a 200 page carrying one is still written); plus the
 * documented policy deltas (a declared static page that answers non-200 fails
 * the build while a dynamic/i18n page follows `dynamicRouteFailure`).
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { assertRejectsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { ssgRender } from '../src/vite/internal/ssg/index.ts';
import { createWinterCgApp } from '../src/vite/internal/server-runtime/wintercg.ts';
import { createMockBundle, defaultOptions, pathExists } from './ssg-render-testlib.ts';
import {
  classifyPageArtifact,
  dispatchPageRender,
  pageArtifactExtension,
} from '../src/vite/internal/ssg/page-artifact.ts';
import type { SsgPageOutput, SsrBundle } from '../src/vite/internal/ssg/index.ts';

// ─── S3-04: the two render owners share ONE artifact contract ─────────
//
// SSG renders static pages through the generated runtime dispatch
// (`app.fetch`) and dynamic/i18n pages through the generated
// `renderRoute()` structured owner. Neither owner can absorb the other without
// changing request-time semantics, so the owners stay split — but what the
// pipeline decides from their results is one contract (page-artifact.ts). These
// tests pin the parity and the documented policy deltas at that seam.

/** A complete document both owners can be made to produce for the same page. */
const PARITY_PAGE =
  '<!DOCTYPE html><html><head><title>same</title></head><body>same page</body></html>';

test('S3-04: the ONE artifact contract normalizes both render owners identically', () => {
  const pageResponse = new Response(PARITY_PAGE, {
    headers: { 'Content-Type': 'text/html; charset=UTF-8' },
  });
  const pageOutput: SsgPageOutput = {
    html: PARITY_PAGE,
    errors: [],
    componentCount: 0,
    renderTimeMs: 0,
  };

  const runtimePage = dispatchPageRender({ kind: 'runtime', response: pageResponse });
  const structuredPage = dispatchPageRender({ kind: 'structured', output: pageOutput });

  // status/headers: the runtime owner contributes its response status and real
  // content type; the structured owner contributes the same status and the one
  // document content type it can produce. The artifact-relevant header agrees.
  expect(runtimePage.status).toEqual(200);
  expect(structuredPage.status).toEqual(200);
  expect(runtimePage.contentType.split(';')[0]).toEqual('text/html');
  expect(structuredPage.contentType.split(';')[0]).toEqual('text/html');
  expect(runtimePage.redirectLocation).toEqual(undefined);
  expect(structuredPage.redirectLocation).toEqual(undefined);
  expect(runtimePage.failures).toEqual([]);
  expect(structuredPage.failures).toEqual([]);

  // body/error: classification is the ONE decision both call sites apply.
  expect(classifyPageArtifact(runtimePage)).toEqual({ kind: 'page' });
  expect(classifyPageArtifact(structuredPage)).toEqual({ kind: 'page' });

  const cases: Array<[Response, SsgPageOutput]> = [
    [
      new Response(null, { status: 302, headers: { Location: '/login' } }),
      {
        html: '',
        status: 302,
        redirect: { location: '/login', status: 302 },
        errors: [],
        componentCount: 0,
        renderTimeMs: 0,
      },
    ],
    [
      new Response('missing', { status: 404 }),
      { html: '', status: 404, notFound: true, errors: [], componentCount: 0, renderTimeMs: 0 },
    ],
    [
      new Response('boom', { status: 500 }),
      {
        html: '',
        status: 500,
        errors: [
          {
            code: 'OPEN_ELEMENT_RENDER_RENDER_FAILED',
            severity: 'error',
            phase: 'render',
            tagName: 'boom-page',
            message: 'render exploded',
            recoverable: false,
          },
        ],
        componentCount: 0,
        renderTimeMs: 0,
      },
    ],
  ];
  for (const [response, output] of cases) {
    const runtimeOutcome = classifyPageArtifact(dispatchPageRender({ kind: 'runtime', response }));
    const structuredOutcome = classifyPageArtifact(
      dispatchPageRender({ kind: 'structured', output }),
    );
    expect(runtimeOutcome.kind).toEqual(structuredOutcome.kind);
    if (runtimeOutcome.kind === 'redirect' && structuredOutcome.kind === 'redirect') {
      expect(structuredOutcome.status).toEqual(runtimeOutcome.status);
      expect(structuredOutcome.location).toEqual(runtimeOutcome.location);
    }
  }

  // The documented header delta: only the content type crosses the artifact
  // seam (it selects the file extension); request-time header policy does not.
  expect(pageArtifactExtension('text/html; charset=UTF-8')).toEqual('html');
  expect(pageArtifactExtension('application/rss+xml')).toEqual('xml');
  expect(pageArtifactExtension('text/plain')).toEqual('txt');
  expect(pageArtifactExtension('')).toEqual('html');
});

test('S3-04: `Location` is a 3xx-only classification signal; a 200 page carrying it is written', () => {
  // HEAD wrote every 200 page regardless of headers. `Location` on a 200 is
  // not a redirect outcome: reading it unconditionally would drop a page whose
  // `middleware.use` added the header and fail the build with a bogus
  // "returned non-200 ... -> 200" diagnostic.
  const pageWithLocation = dispatchPageRender({
    kind: 'runtime',
    response: new Response(PARITY_PAGE, {
      headers: { 'Content-Type': 'text/html; charset=UTF-8', Location: '/canonical-target' },
    }),
  });
  expect(pageWithLocation.redirectLocation).toEqual(undefined);
  expect(classifyPageArtifact(pageWithLocation)).toEqual({ kind: 'page' });

  // A 3xx status is the redirect signal; its Location is carried for the log.
  expect(
    classifyPageArtifact(
      dispatchPageRender({
        kind: 'runtime',
        response: new Response(null, { status: 302, headers: { Location: '/login' } }),
      }),
    ),
  ).toEqual({ kind: 'redirect', status: 302, location: '/login' });
  // A 3xx without Location is still a redirect by status.
  expect(
    classifyPageArtifact(
      dispatchPageRender({ kind: 'runtime', response: new Response(null, { status: 301 }) }),
    ),
  ).toEqual({ kind: 'redirect', status: 301, location: undefined });

  // The unified contract is stricter than the old structured pure function for
  // a status the structured protocol never emits (success carries no status;
  // redirect/not-found/render-failure carry 3xx/404/5xx): 2xx!=200 is a failure.
  for (const status of [201, 204, 206]) {
    const output: SsgPageOutput = {
      html: PARITY_PAGE,
      status,
      errors: [],
      componentCount: 0,
      renderTimeMs: 0,
    };
    expect(classifyPageArtifact(dispatchPageRender({ kind: 'structured', output }))).toEqual({
      kind: 'failure',
      status,
      messages: [],
    });
  }
});

test('S3-04: the same logical page through both owners publishes the same artifact bytes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-render-owner-parity-'));
  try {
    const app = createWinterCgApp();
    app.use(
      '*',
      () => new Response(PARITY_PAGE, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } }),
    );
    const bundle = createMockBundle({
      default: app,
      routeInfo: [
        { path: '/', tagName: 'index-page', isDynamic: false, paramNames: [] },
        { path: '/blog/:slug', tagName: 'blog-page', isDynamic: true, paramNames: ['slug'] },
      ],
      renderRoute: (() =>
        Promise.resolve({
          html: PARITY_PAGE,
          errors: [],
          componentCount: 0,
          renderTimeMs: 0,
        } as SsgPageOutput)) as SsrBundle['renderRoute'],
      getStaticPaths: (() => Promise.resolve([{ slug: 'a' }])) as SsrBundle['getStaticPaths'],
    });

    await ssgRender(bundle, { ...defaultOptions, root, outDir: 'dist', viewTransition: false });

    const staticArtifact = await readFile(join(root, 'dist', 'index.html'), 'utf8');
    const structuredArtifact = await readFile(
      join(root, 'dist', 'blog', 'a', 'index.html'),
      'utf8',
    );
    expect(staticArtifact).toEqual(PARITY_PAGE);
    expect(structuredArtifact).toEqual(PARITY_PAGE);
    // Same input, same body: the contract is owner-independent.
    expect(structuredArtifact).toEqual(staticArtifact);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('S3-04: neither owner writes a non-200 page artifact (status/error parity)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-render-owner-status-'));
  try {
    // Static owner: a declared static page answering 500 fails the build.
    const staticApp = createWinterCgApp();
    staticApp.use('*', () => new Response('boom', { status: 500 }));
    const staticBundle = createMockBundle({
      default: staticApp,
      routeInfo: [{ path: '/', tagName: 'index-page', isDynamic: false, paramNames: [] }],
    });
    await assertRejectsIncludes(
      () =>
        ssgRender(staticBundle, { ...defaultOptions, root, outDir: 'dist', viewTransition: false }),
      Error,
      '/',
    );
    expect(await pathExists(join(root, 'dist', 'index.html'))).toEqual(false);

    // Structured owner: a defined 500 output fails the build under the default
    // fail policy and never reaches disk.
    const dynamicBundle = createMockBundle({
      default: staticApp,
      routeInfo: [
        { path: '/', tagName: 'index-page', isDynamic: false, paramNames: [] },
        { path: '/blog/:slug', tagName: 'blog-page', isDynamic: true, paramNames: ['slug'] },
      ],
      renderRoute: (() =>
        Promise.resolve({
          html: '<html><body>500</body></html>',
          status: 500,
          errors: [
            {
              code: 'OPEN_ELEMENT_RENDER_RENDER_FAILED',
              severity: 'error',
              phase: 'render',
              tagName: 'blog-page',
              message: 'render exploded',
              recoverable: false,
            },
          ],
          componentCount: 0,
          renderTimeMs: 0,
        } as SsgPageOutput)) as SsrBundle['renderRoute'],
      getStaticPaths: (() => Promise.resolve([{ slug: 'a' }])) as SsrBundle['getStaticPaths'],
    });
    await assertRejectsIncludes(
      () =>
        ssgRender(dynamicBundle, {
          ...defaultOptions,
          root,
          outDir: 'dist',
          viewTransition: false,
        }),
      Error,
      '/blog/a',
    );
    expect(await pathExists(join(root, 'dist', 'blog', 'a', 'index.html'))).toEqual(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('S3-04: redirect/not-found outcomes are route results, never 200 artifacts, on both owners', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-render-owner-outcome-'));
  try {
    const svgLikeApp = createWinterCgApp();
    svgLikeApp.use('*', () => new Response('ok'));
    const dynamicBundle = (output: SsgPageOutput) =>
      createMockBundle({
        default: svgLikeApp,
        routeInfo: [
          { path: '/', tagName: 'index-page', isDynamic: false, paramNames: [] },
          { path: '/blog/:slug', tagName: 'blog-page', isDynamic: true, paramNames: ['slug'] },
        ],
        renderRoute: (() => Promise.resolve(output)) as SsrBundle['renderRoute'],
        getStaticPaths: (() => Promise.resolve([{ slug: 'a' }])) as SsrBundle['getStaticPaths'],
      });

    // Dynamic owner: redirect and not-found are skipped (warn), not persisted.
    await ssgRender(
      dynamicBundle({
        ...{ html: '<html><body>moved</body></html>' },
        status: 302,
        redirect: { location: '/login', status: 302 },
        errors: [],
        componentCount: 0,
        renderTimeMs: 0,
      }),
      {
        ...defaultOptions,
        root,
        outDir: 'redirect',
        viewTransition: false,
      },
    );
    expect(await pathExists(join(root, 'redirect', 'blog', 'a', 'index.html'))).toEqual(false);
    await ssgRender(
      dynamicBundle({
        html: '<html><body>gone</body></html>',
        status: 404,
        notFound: true,
        errors: [],
        componentCount: 0,
        renderTimeMs: 0,
      }),
      {
        ...defaultOptions,
        root,
        outDir: 'notfound',
        viewTransition: false,
      },
    );
    expect(await pathExists(join(root, 'notfound', 'blog', 'a', 'index.html'))).toEqual(false);

    // Static owner: a declared static page that answers 302/404 is a build
    // error under the static policy (policy delta, pinned here) and nothing is
    // persisted.
    for (const [outDir, status] of [
      ['static-redirect', 302],
      ['static-notfound', 404],
    ] as const) {
      const app = createWinterCgApp();
      app.use(
        '*',
        () =>
          new Response('outcome', {
            status,
            headers: status === 302 ? { Location: '/login' } : {},
          }),
      );
      await assertRejectsIncludes(
        () =>
          ssgRender(
            createMockBundle({
              default: app,
              routeInfo: [{ path: '/', tagName: 'index-page', isDynamic: false, paramNames: [] }],
            }),
            { ...defaultOptions, root, outDir, viewTransition: false },
          ),
        Error,
        'non-200',
      );
      expect(await pathExists(join(root, outDir, 'index.html'))).toEqual(false);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('S3-04: i18n locale copies are the structured owner only; the runtime owner never sees a locale', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-render-owner-i18n-'));
  try {
    const requestedPaths: string[] = [];
    const app = createWinterCgApp();
    app.use('*', (request) => {
      requestedPaths.push(new URL(request.url).pathname);
      return new Response('<html><body>default locale</body></html>', {
        headers: { 'Content-Type': 'text/html; charset=UTF-8' },
      });
    });
    const locales: string[] = [];
    const bundle = createMockBundle({
      default: app,
      routeInfo: [{ path: '/guide', tagName: 'guide-page', isDynamic: false, paramNames: [] }],
      renderRoute: ((_path: string, opts?: Record<string, unknown>) => {
        locales.push(String(opts?.locale));
        return Promise.resolve({
          html: `<html><body>${String(opts?.locale)} locale</body></html>`,
          errors: [],
          componentCount: 0,
          renderTimeMs: 0,
        } as SsgPageOutput);
      }) as SsrBundle['renderRoute'],
    });

    await ssgRender(
      bundle,
      { ...defaultOptions, root, outDir: 'dist', viewTransition: false },
      { i18nOptions: { locales: ['en', 'zh'], defaultLocale: 'en' } },
    );

    // The default-locale page is the runtime owner's render: a plain request,
    // no locale channel exists on that dispatch at build time.
    expect(requestedPaths).toContain('/guide');
    expect(requestedPaths.some((path) => path.startsWith('/zh') || path === '/en/guide')).toEqual(
      false,
    );
    // Only the non-default locale copy goes through the structured owner, with
    // the locale/lang it needs to render.
    expect(locales).toEqual(['zh']);

    expect(await readFile(join(root, 'dist', 'guide', 'index.html'), 'utf8')).toContain(
      'default locale',
    );
    expect(await readFile(join(root, 'dist', 'zh', 'guide', 'index.html'), 'utf8')).toContain(
      'zh locale',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('S3-04: a static 200 page carrying Location is still written (HEAD parity)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-render-owner-location-'));
  try {
    const app = createWinterCgApp();
    app.use(
      '*',
      () =>
        new Response(PARITY_PAGE, {
          headers: {
            'Content-Type': 'text/html; charset=UTF-8',
            Location: '/canonical-target',
          },
        }),
    );
    const bundle = createMockBundle({
      default: app,
      routeInfo: [{ path: '/', tagName: 'index-page', isDynamic: false, paramNames: [] }],
    });

    await ssgRender(bundle, { ...defaultOptions, root, outDir: 'dist', viewTransition: false });

    expect(await readFile(join(root, 'dist', 'index.html'), 'utf8')).toEqual(PARITY_PAGE);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('S3-04: runtime-only response headers never reach the artifact; content type is the one crossing header', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-render-owner-headers-'));
  try {
    const app = createWinterCgApp();
    const pages: Record<string, () => Response> = {
      '/': () =>
        new Response(PARITY_PAGE, {
          headers: {
            'Content-Type': 'text/html; charset=UTF-8',
            'Cache-Control': 'private, no-cache',
            'Set-Cookie': 'session=abc',
            'X-Frame-Options': 'DENY',
          },
        }),
      '/feed': () =>
        new Response('<rss></rss>', {
          headers: { 'Content-Type': 'application/rss+xml; charset=UTF-8' },
        }),
    };
    app.use('*', (request, next) => {
      const respond = pages[new URL(request.url).pathname];
      return respond ? respond() : next();
    });
    const bundle = createMockBundle({
      default: app,
      routeInfo: [
        { path: '/', tagName: 'index-page', isDynamic: false, paramNames: [] },
        { path: '/feed', tagName: 'feed-page', isDynamic: false, paramNames: [] },
      ],
    });

    await ssgRender(bundle, { ...defaultOptions, root, outDir: 'dist', viewTransition: false });

    const html = await readFile(join(root, 'dist', 'index.html'), 'utf8');
    expect(html).toEqual(PARITY_PAGE);
    for (const header of ['private, no-cache', 'Set-Cookie', 'X-Frame-Options', 'session=abc']) {
      expect(
        html.includes(header),
        `request-time header ${header} must not reach the artifact`,
      ).toEqual(false);
    }

    // The content type is the one crossing header: it selects the extension
    // (toSSG-compatible), so a non-HTML static page keeps its own file type.
    const feed = await readFile(join(root, 'dist', 'feed.xml'), 'utf8');
    expect(feed).toEqual('<rss></rss>');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

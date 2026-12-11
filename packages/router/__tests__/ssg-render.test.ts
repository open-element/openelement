/**
 * @openelement/router - ssg-render.ts tests
 */

import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, onTestFinished, test, vi } from 'vitest';
import { assertRejectsIncludes, assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { ssgRender } from '../src/vite/internal/ssg/index.ts';
import { SERVER_MANIFEST_VERSION } from '../src/vite/internal/ssg/ssg-render.ts';
import { createWinterCgApp } from '../src/vite/internal/server-runtime/wintercg.ts';
import { resolveDynamicRoutePath } from '../src/vite/internal/ssg/ssg-helpers.ts';
import { tryStatic } from '../src/vite/internal/static-serve.ts';
import {
  readSsgOutputManifest,
  SSG_OUTPUT_MANIFEST_VERSION,
} from '../src/vite/internal/ssg/output-manifest.ts';
import { checkPublishOutput, writePublishOutput } from '../src/vite/internal/publish-manifest.ts';
import type { SsgPageOutput, SsrBundle } from '../src/vite/internal/ssg/index.ts';
import { createMockBundle, pathExists } from './ssg-render-testlib.ts';

const BLOG_ROUTE = {
  path: '/blog/:slug',
  tagName: 'blog-page',
  isDynamic: true,
  paramNames: ['slug'],
};
const LOCALES = { i18nOptions: { locales: ['en', 'zh'], defaultLocale: 'en' } };

async function renderProject() {
  const root = await mkdtemp(join(tmpdir(), 'oe-ssg-render-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  return { options: { root, outDir: 'dist' }, outDir: join(root, 'dist') };
}

test('resolveDynamicRoutePath encodes safe params', () => {
  expect(resolveDynamicRoutePath('/blog/:slug', ['slug'], { slug: 'hello world' })).toEqual(
    '/blog/hello%20world',
  );
});

test('resolveDynamicRoutePath rejects path traversal params', () => {
  assertThrowsIncludes(
    () => resolveDynamicRoutePath('/blog/:slug', ['slug'], { slug: '../evil' }),
    Error,
    'Unsafe value',
  );
  assertThrowsIncludes(
    () => resolveDynamicRoutePath('/blog/:slug', ['slug'], { slug: '..' }),
    Error,
    'Unsafe value',
  );
  assertThrowsIncludes(
    () => resolveDynamicRoutePath('/blog/:slug', ['slug'], { slug: 'a/b' }),
    Error,
    'Unsafe value',
  );
});

test('resolveDynamicRoutePath rejects missing params', () => {
  assertThrowsIncludes(
    () => resolveDynamicRoutePath('/blog/:slug', ['slug'], {}),
    Error,
    'Missing value',
  );
});

test('ssgRender - rejects when module has no default export', async () => {
  const { options } = await renderProject();
  const bundle = createMockBundle({ default: undefined });
  await assertRejectsIncludes(
    () => ssgRender(bundle as SsrBundle, options),
    Error,
    'no dispatchable server app',
  );
});

test('ssgRender - throws when routeInfo is empty', async () => {
  const { options } = await renderProject();
  const bundle = createMockBundle({ routeInfo: [] });
  await assertRejectsIncludes(() => ssgRender(bundle, options), Error, 'routeInfo is empty');
});

test('ssgRender - never emits an ISR manifest (#1217: ISR removed in v0.44)', async () => {
  const { options, outDir } = await renderProject();
  const bundle = createMockBundle({
    routeInfo: [{ path: '/', tagName: 'index-page', isDynamic: false, paramNames: [] }],
  });

  await ssgRender(bundle, options);

  expect(await pathExists(`${outDir}/isr-manifest.json`)).toEqual(false);
});

test('ssgRender - handles dynamic routes with no getStaticPaths', async () => {
  const { options } = await renderProject();
  const bundle = createMockBundle({
    routeInfo: [
      { path: '/blog/:slug', tagName: 'blog-page', isDynamic: true, paramNames: ['slug'] },
    ],
    renderRoute: undefined,
    getStaticPaths: undefined,
  });
  await ssgRender(bundle, options);
});

test('ssgRender - getStaticPaths failure aborts build under fail policy (default)', async () => {
  const { options } = await renderProject();
  const bundle = createMockBundle({
    routeInfo: [
      { path: '/blog/:slug', tagName: 'blog-page', isDynamic: true, paramNames: ['slug'] },
    ],
    renderRoute: (() =>
      Promise.resolve({
        html: '<html><body>test</body></html>',
        errors: [],
        componentCount: 0,
        renderTimeMs: 0,
      } as SsgPageOutput)) as SsrBundle['renderRoute'],
    getStaticPaths: (() => Promise.reject(new Error('fail'))) as SsrBundle['getStaticPaths'],
  });
  await assertRejectsIncludes(
    () => ssgRender(bundle, options),
    Error,
    'getStaticPaths for /blog/:slug failed',
  );
});

test('ssgRender - getStaticPaths failure logs and continues under warn policy', async () => {
  const { options, outDir } = await renderProject();
  const getStaticPaths = vi.fn(() => Promise.reject(new Error('paths exploded')));
  const renderRoute = vi.fn();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  onTestFinished(() => {
    warn.mockRestore();
  });
  const bundle = createMockBundle({
    routeInfo: [BLOG_ROUTE],
    renderRoute,
    getStaticPaths,
  });
  await ssgRender(bundle, { ...options, dynamicRouteFailure: 'warn' }, LOCALES);
  expect(getStaticPaths.mock.calls).toHaveLength(2);
  expect(renderRoute).not.toHaveBeenCalled();
  expect(warn.mock.calls.flat().join('\n')).toContain(
    'i18n: getStaticPaths for /blog/:slug failed',
  );
  expect(await pathExists(join(outDir, 'blog'))).toBe(false);
  expect(await pathExists(join(outDir, 'zh', 'blog'))).toBe(false);
});

test('ssgRender - handles empty getStaticPaths gracefully', async () => {
  const { options } = await renderProject();
  const bundle = createMockBundle({
    routeInfo: [
      { path: '/blog/:slug', tagName: 'blog-page', isDynamic: true, paramNames: ['slug'] },
    ],
    renderRoute: (() =>
      Promise.resolve({
        html: '<html><body>test</body></html>',
        errors: [],
        componentCount: 0,
        renderTimeMs: 0,
      } as SsgPageOutput)) as SsrBundle['renderRoute'],
    getStaticPaths: (() => Promise.resolve([])) as SsrBundle['getStaticPaths'],
  });
  await ssgRender(bundle, options);
});

test('ssgRender - getStaticPaths runs once per dynamic route across dynamic and i18n expansion (V3-M4)', async () => {
  // Before this row the dynamic expansion discarded its getStaticPaths()
  // answer and the i18n expansion invoked the author function again per
  // locale. The ONE answer reaches both owners now.
  const root = await mkdtemp(join(tmpdir(), 'oe-ssg-static-paths-'));
  try {
    const calls: string[] = [];
    const renderRoute: NonNullable<SsrBundle['renderRoute']> = (_path, opts) =>
      Promise.resolve({
        html: `<html><head><title>${opts?.title ?? 'Route Title'}</title></head><body>dynamic</body></html>`,
        errors: [],
        componentCount: 0,
        renderTimeMs: 0,
      });
    const bundle = createMockBundle({
      routeInfo: [
        { path: '/blog/:slug', tagName: 'blog-page', isDynamic: true, paramNames: ['slug'] },
      ],
      renderRoute,
      getStaticPaths: ((path: string) => {
        calls.push(path);
        return Promise.resolve([{ slug: 'a' }]);
      }) as SsrBundle['getStaticPaths'],
    });
    await ssgRender(
      bundle,
      { root, outDir: 'dist', viewTransition: false, html: { title: 'Global Title' } },
      LOCALES,
    );
    expect(calls).toEqual(['/blog/:slug']);
    for (const path of ['blog/a/index.html', 'zh/blog/a/index.html']) {
      const html = await readFile(join(root, 'dist', path), 'utf8');
      expect(html).toContain('<title>Route Title</title>');
    }
    expect(await pathExists(join(root, 'dist', 'en/blog/a/index.html'))).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('ssgRender - a redirect-only dynamic route still renders locale copies from the ONE answer (V3-M4)', async () => {
  // A default-locale redirect is a route outcome, not evidence the parameter
  // set does not exist: the locale copies must still be attempted, reusing the
  // SAME getStaticPaths() answer. The written-only map cannot drive that.
  const root = await mkdtemp(join(tmpdir(), 'oe-ssg-redirect-locale-'));
  try {
    const calls: string[] = [];
    const redirectOutput = {
      html: '<html><body>Redirecting</body></html>',
      errors: [],
      componentCount: 0,
      renderTimeMs: 0,
      status: 302,
      redirect: { location: '/login', status: 302 },
    } as SsgPageOutput;
    const bundle = createMockBundle({
      routeInfo: [
        { path: '/blog/:slug', tagName: 'blog-page', isDynamic: true, paramNames: ['slug'] },
      ],
      renderRoute: ((_path, opts) => {
        const slug = (opts?.params as Record<string, string>).slug;
        if (opts?.locale === 'zh') {
          return Promise.resolve({
            html: `<html><body>zh ${slug}</body></html>`,
            errors: [],
            componentCount: 0,
            renderTimeMs: 0,
          } as SsgPageOutput);
        }
        return Promise.resolve(redirectOutput);
      }) as SsrBundle['renderRoute'],
      getStaticPaths: ((path: string) => {
        calls.push(path);
        return Promise.resolve([{ slug: 'a' }]);
      }) as SsrBundle['getStaticPaths'],
    });
    await ssgRender(
      bundle,
      { root, outDir: 'dist', viewTransition: false },
      { i18nOptions: { locales: ['en', 'zh'], defaultLocale: 'en' } },
    );
    expect(calls).toEqual(['/blog/:slug']);
    expect(await pathExists(join(root, 'dist', 'blog/a/index.html'))).toEqual(false);
    expect(await pathExists(join(root, 'dist', 'zh/blog/a/index.html'))).toEqual(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('ssgRender - a redirect-only param keeps its locale copy from the mixed answer (V3-M4)', async () => {
  // Mixed default-locale outcomes: `a` is written, `b` redirects. The locale
  // pass renders the RAW answer [a, b], so b's zh copy is written exactly as
  // the pre-V3-M4 expansion did; `a` is not rendered twice.
  const root = await mkdtemp(join(tmpdir(), 'oe-ssg-mixed-locale-'));
  try {
    const calls: string[] = [];
    const bundle = createMockBundle({
      routeInfo: [
        { path: '/blog/:slug', tagName: 'blog-page', isDynamic: true, paramNames: ['slug'] },
      ],
      renderRoute: ((_path, opts) => {
        const params = opts?.params as Record<string, string>;
        const locale = opts?.locale;
        if (locale === 'zh') {
          return Promise.resolve({
            html: `<html><body>zh ${params.slug}</body></html>`,
            errors: [],
            componentCount: 0,
            renderTimeMs: 0,
          } as SsgPageOutput);
        }
        if (params.slug === 'b') {
          return Promise.resolve({
            html: '<html><body>Redirecting</body></html>',
            errors: [],
            componentCount: 0,
            renderTimeMs: 0,
            status: 302,
            redirect: { location: '/login', status: 302 },
          } as SsgPageOutput);
        }
        return Promise.resolve({
          html: '<html><body>default a</body></html>',
          errors: [],
          componentCount: 0,
          renderTimeMs: 0,
        } as SsgPageOutput);
      }) as SsrBundle['renderRoute'],
      getStaticPaths: ((path: string) => {
        calls.push(path);
        return Promise.resolve([{ slug: 'a' }, { slug: 'b' }]);
      }) as SsrBundle['getStaticPaths'],
    });
    await ssgRender(
      bundle,
      { root, outDir: 'dist', viewTransition: false },
      { i18nOptions: { locales: ['en', 'zh'], defaultLocale: 'en' } },
    );
    expect(calls).toEqual(['/blog/:slug']);
    expect(await pathExists(join(root, 'dist', 'blog/a/index.html'))).toEqual(true);
    expect(await pathExists(join(root, 'dist', 'blog/b/index.html'))).toEqual(false);
    expect(await pathExists(join(root, 'dist', 'zh/blog/a/index.html'))).toEqual(true);
    expect(await pathExists(join(root, 'dist', 'zh/blog/b/index.html'))).toEqual(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('ssgRender publishes the same-origin transition stylesheet only while enabled', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-view-transition-'));
  const app = createWinterCgApp();
  app.use(
    '*',
    () =>
      new Response('<html><head></head><body>Static page</body></html>', {
        headers: { 'Content-Type': 'text/html; charset=UTF-8' },
      }),
  );
  const bundle = createMockBundle({ default: app });
  const dist = join(root, 'dist');
  const authoredPath = 'assets/author.css';
  const authoredStyle = join(dist, authoredPath);
  const publish = () => {
    const { pages, viewTransitionStyle } = readSsgOutputManifest(dist);
    writePublishOutput(dist, [
      authoredPath,
      ...pages,
      ...(viewTransitionStyle ? [viewTransitionStyle] : []),
    ]);
    return checkPublishOutput(dist);
  };
  const options = {
    root,
    outDir: 'dist',
    base: '/book/',
    middleware: { csp: { policy: "default-src 'none'; style-src 'self'" } },
  };
  try {
    await mkdir(dirname(authoredStyle), { recursive: true });
    await writeFile(authoredStyle, 'body { color: red; }');
    await ssgRender(bundle, options);

    const home = await readFile(join(dist, 'index.html'), 'utf8');
    const nested = await readFile(join(dist, 'about/index.html'), 'utf8');
    expect(home).not.toMatch(/<(?:style|script)\b/);
    const path = home.match(/href="\/book\/(assets\/open-view-transition-[a-f0-9]{12}\.css)"/)?.[1];
    if (!path) throw new Error('Expected a published view-transition stylesheet link');
    expect(nested).toContain(`/book/${path}`);
    expect(home.indexOf('Content-Security-Policy')).toBeLessThan(home.indexOf(`/book/${path}`));
    const publicOutput = publish();
    expect(publicOutput.files.has(path)).toBe(true);
    const css = tryStatic(publicOutput.root, `/${path}`);
    expect(css?.headers.get('content-type')).toContain('text/css');
    expect(css?.headers.get('cache-control')).toContain('immutable');
    expect(await css?.text()).toContain('prefers-reduced-motion: reduce');

    await ssgRender(bundle, options);
    expect(await readFile(join(dist, 'index.html'), 'utf8')).toBe(home);
    await ssgRender(bundle, { ...options, viewTransition: false });
    expect(await readFile(join(dist, 'index.html'), 'utf8')).not.toContain('open-view-transition');
    const disabledOutput = publish();
    expect(disabledOutput.files.has(path)).toBe(false);
    expect(tryStatic(disabledOutput.root, `/${path}`)).toBeNull();
    expect(tryStatic(dist, `/${path}`)).not.toBeNull();
    expect(await readFile(join(disabledOutput.root, authoredPath), 'utf8')).toBe(
      'body { color: red; }',
    );

    await ssgRender(bundle, options);
    await writeFile(join(dist, path), 'body { color: green; }');
    await ssgRender(bundle, { ...options, viewTransition: false });
    expect(publish().files.has(path)).toBe(false);
    expect(await readFile(join(dist, path), 'utf8')).toBe('body { color: green; }');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('ssgRender emits document speculation only when enabled', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-speculation-'));
  const app = createWinterCgApp();
  app.use(
    '*',
    () =>
      new Response('<html><head></head><body></body></html>', {
        headers: { 'Content-Type': 'text/html; charset=UTF-8' },
      }),
  );
  const bundle = createMockBundle({ default: app });
  bundle.routeInfo!.push({
    path: '/blog/:slug',
    tagName: 'blog-post',
    isDynamic: true,
    paramNames: ['slug'],
  });
  try {
    await ssgRender(bundle, { root, outDir: 'default' });
    expect(await readFile(join(root, 'default', 'index.html'), 'utf8')).not.toContain(
      'type="speculationrules"',
    );

    await ssgRender(bundle, { root, outDir: 'opt-in', speculation: true });
    const html = await readFile(join(root, 'opt-in', 'index.html'), 'utf8');
    const payload = /<script type="speculationrules">([\s\S]*?)<\/script>/.exec(html)?.[1];
    expect(JSON.parse(payload!)).toEqual({
      prerender: [
        { source: 'list', urls: ['/'], eagerness: 'moderate' },
        { where: { href_matches: '/about' }, eagerness: 'conservative' },
      ],
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('ssgRender - output mkdir failure aborts the build with the fs error (#674)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    // A regular file sits where the output directory must be created, so the
    // recursive mkdir fails (ENOTDIR). Previously this was swallowed and the
    // build misreported the root cause downstream.
    await writeFile(`${root}/dist`, 'blocker');
    const bundle = createMockBundle();

    const error = await assertRejectsIncludes(
      () => ssgRender(bundle, { root, outDir: './dist' }),
      Error,
    );
    expect(String(error)).toContain('dist');
  } finally {
    await rm(root, { recursive: true }).catch(() => {});
  }
});

test('ssgRender preserves the original response body error as the cause', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-prerender-body-error-'));
  try {
    const cause = new Error('response stream interrupted');
    const app = createWinterCgApp();
    app.use(
      '*',
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(cause);
            },
          }),
          { headers: { 'Content-Type': 'text/html' } },
        ),
    );
    const error = await assertRejectsIncludes(
      () => ssgRender(createMockBundle({ default: app }), { root, outDir: './dist' }),
      Error,
      'Error processing response: response stream interrupted',
    );
    expect(error.cause).toBe(cause);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('ssgRender - static non-200 routes fail the build (#600)', async () => {
  const { options, outDir } = await renderProject();
  const app = createWinterCgApp();
  const html = (body: string, status = 200) =>
    new Response(body, {
      status,
      headers: { 'Content-Type': 'text/html; charset=UTF-8' },
    });
  const pages: Record<string, () => Response> = {
    '/': () => html('<html><body>ok</body></html>'),
    '/missing': () => html('<html><body>not found</body></html>', 404),
    '/boom': () => html('<html><body>error</body></html>', 500),
    '/moved': () => new Response(null, { status: 302, headers: { Location: '/' } }),
  };
  app.use('*', (request, next) => {
    const respond = pages[new URL(request.url).pathname];
    return respond ? respond() : next();
  });
  const bundle = createMockBundle({
    default: app,
    routeInfo: [
      { path: '/', tagName: 'index-page', isDynamic: false, paramNames: [] },
      { path: '/missing', tagName: 'missing-page', isDynamic: false, paramNames: [] },
      { path: '/boom', tagName: 'boom-page', isDynamic: false, paramNames: [] },
      { path: '/moved', tagName: 'moved-page', isDynamic: false, paramNames: [] },
    ],
  });

  let err: unknown;
  try {
    await ssgRender(bundle, options);
  } catch (e) {
    err = e;
  }
  expect(err instanceof Error, 'expected SSG to throw on static non-200').toBeTruthy();
  expect(String(err).includes('non-200'), 'error must mention non-200').toBeTruthy();
  expect(String(err).includes('/missing'), 'error must list failing paths').toBeTruthy();
  expect(String(err).includes('/boom')).toBeTruthy();
  expect(String(err).includes('/moved')).toBeTruthy();

  // Non-200 pages are not persisted; the 200 page may already be written.
  expect(await pathExists(`${outDir}/missing.html`)).toEqual(false);
  expect(await pathExists(`${outDir}/missing/index.html`)).toEqual(false);
  expect(await pathExists(`${outDir}/boom.html`)).toEqual(false);
  expect(await pathExists(`${outDir}/boom/index.html`)).toEqual(false);
});

test('ssgRender - dynamic-route defined 500 output fails the pipeline and writes nothing', async () => {
  const { options, outDir } = await renderProject();
  const bundle = createMockBundle({
    routeInfo: [
      { path: '/', tagName: 'index-page', isDynamic: false, paramNames: [] },
      {
        path: '/blog/:slug',
        tagName: 'blog-page',
        isDynamic: true,
        paramNames: ['slug'],
      },
    ],
    renderRoute: (() =>
      Promise.resolve({
        html: '<html><body>500 Internal Server Error</body></html>',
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

  await assertRejectsIncludes(() => ssgRender(bundle, options), Error, '/blog/a');
  expect(await pathExists(`${outDir}/blog/a/index.html`)).toEqual(false);
});

test.each([
  { params: { slug: 'broken' }, reason: 'render exploded' },
  { params: { slug: '../outside' }, reason: 'Unsafe value for route parameter' },
  { params: {}, reason: 'Missing value for route parameter' },
])('ssgRender rejects invalid dynamic output: $reason', async ({ params, reason }) => {
  const { options, outDir } = await renderProject();
  const bundle = createMockBundle({
    routeInfo: [BLOG_ROUTE],
    getStaticPaths: () => Promise.resolve([params as Record<string, string>]),
    renderRoute: () => Promise.reject(new Error('render exploded')),
  });
  await expect(ssgRender(bundle, options, LOCALES)).rejects.toMatchObject({
    code: 'OE_SSG_RENDER_FAILED',
    message: expect.stringContaining(reason),
  });
  expect(await pathExists(join(outDir, 'blog'))).toBe(false);
  expect(await pathExists(join(outDir, 'zh', 'blog'))).toBe(false);
});

test('ssgRender - dynamic-route failure in warn mode skips the failed page', async () => {
  const { options, outDir } = await renderProject();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  onTestFinished(() => {
    warn.mockRestore();
  });
  const bundle = createMockBundle({
    routeInfo: [
      { path: '/', tagName: 'index-page', isDynamic: false, paramNames: [] },
      {
        path: '/blog/:slug',
        tagName: 'blog-page',
        isDynamic: true,
        paramNames: ['slug'],
      },
    ],
    renderRoute: ((_path: string, opts?: Record<string, unknown>) => {
      const slug = (opts?.params as Record<string, string>).slug;
      if (slug === 'c' && opts?.locale !== 'zh') throw new Error('render exploded');
      return Promise.resolve(
        slug === 'a' || opts?.locale === 'zh'
          ? ({
              html: '<html><body>ok</body></html>',
              errors: [],
              componentCount: 0,
              renderTimeMs: 0,
            } as SsgPageOutput)
          : ({
              html: '<html><body>500 Internal Server Error</body></html>',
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
            } as SsgPageOutput),
      );
    }) as SsrBundle['renderRoute'],
    getStaticPaths: () =>
      Promise.resolve([{ slug: 'a' }, { slug: 'b' }, { slug: 'c' }, { slug: '../outside' }]),
  });

  await ssgRender(bundle, { ...options, dynamicRouteFailure: 'warn' }, LOCALES);
  for (const path of ['blog/a', 'zh/blog/a', 'zh/blog/b', 'zh/blog/c']) {
    expect(await pathExists(join(outDir, path, 'index.html')), path).toBe(true);
  }
  for (const path of ['blog/b', 'blog/c', 'outside', 'zh/outside']) {
    expect(await pathExists(join(outDir, path, 'index.html')), path).toBe(false);
  }
  const unsafe = warn.mock.calls
    .map((args) => args.join(' '))
    .filter((line) => line.includes('unresolvable static-path params'));
  expect(unsafe).toHaveLength(2);
  expect(unsafe[0]).toContain('Unsafe value for route parameter');
  expect(unsafe[0]).toContain('../outside');
  expect(unsafe[1]).toContain('i18n: dynamic route /blog/:slug');
});

test('ssgRender - request-time routes skip prerender and emit server artifacts', async () => {
  const { options, outDir } = await renderProject();
  const app = createWinterCgApp();
  const page = (body: string) =>
    new Response(`<html><body>${body}</body></html>`, {
      headers: { 'Content-Type': 'text/html; charset=UTF-8' },
    });
  const pages: Record<string, () => Response> = {
    '/': () => page('static home'),
    '/live': () => page('request time'),
  };
  app.use('*', (request, next) => {
    const respond = pages[new URL(request.url).pathname];
    return respond ? respond() : next();
  });
  const bundle = createMockBundle({
    default: app,
    routeInfo: [
      { path: '/', tagName: 'index-page', isDynamic: false, paramNames: [] },
      {
        path: '/live',
        tagName: 'live-page',
        isDynamic: false,
        paramNames: [],
        rendering: 'dynamic',
        hasAction: true,
      },
    ],
  });

  await ssgRender(bundle, options);

  // The static route is prerendered; the request-time route is not.
  expect(
    await pathExists(`${outDir}/index.html`),
    'static route should be prerendered',
  ).toBeTruthy();
  expect(
    !(await pathExists(`${outDir}/live/index.html`)) && !(await pathExists(`${outDir}/live.html`)),
    'request-time route must not be prerendered',
  ).toBeTruthy();

  // Server artifacts land next to the SSR bundle.
  const manifest = JSON.parse(await readFile(`${outDir}/server/server-manifest.json`, 'utf8'));
  expect(manifest).toEqual({
    // The writer stamps the same constant the build-evidence reader verifies.
    version: SERVER_MANIFEST_VERSION,
    requestTimeRoutes: [{ path: '/live', paramNames: [], hasAction: true }],
  });
  const serverEntry = await readFile(`${outDir}/server/index.js`, 'utf8');
  expect(serverEntry.includes('openElementHandler')).toBeTruthy();
  expect(serverEntry.includes('const nitroHandler')).toBeTruthy();
  expect(serverEntry.includes("from './entry.js'")).toBeTruthy();

  // No second production server is generated: local preview is served by
  // the start CLI from TypeScript source and deploys go through the Nitro
  // mount, so dist/server carries only the portable fetch entry.
  expect(await pathExists(`${outDir}/server/serve.mjs`), 'serve.mjs must not be generated').toEqual(
    false,
  );
});

test('ssgRender - index route under a directory prefix gets a clean URL (#956)', async () => {
  const { options, outDir } = await renderProject();
  const app = createWinterCgApp();
  const page = (body: string) =>
    new Response(`<html><body>${body}</body></html>`, {
      headers: { 'Content-Type': 'text/html; charset=UTF-8' },
    });
  const pages: Record<string, () => Response> = {
    '/': () => page('home'),
    '/blog': () => page('blog index'),
    '/blog/first-post': () => page('first post'),
  };
  app.use('*', (request, next) => {
    const respond = pages[new URL(request.url).pathname];
    return respond ? respond() : next();
  });
  const bundle = createMockBundle({
    default: app,
    routeInfo: [
      { path: '/', tagName: 'index-page', isDynamic: false, paramNames: [] },
      { path: '/blog', tagName: 'blog-index-page', isDynamic: false, paramNames: [] },
      { path: '/blog/first-post', tagName: 'blog-post-page', isDynamic: false, paramNames: [] },
    ],
  });

  await ssgRender(bundle, options);

  // /blog must become blog/index.html even though blog/ already exists for
  // the article pages — before #956 the flat blog.html survived, which kept
  // /blog out of the sitemap while /blog/* articles were listed.
  expect(
    await pathExists(`${outDir}/blog/index.html`),
    'blog index must use a clean URL',
  ).toBeTruthy();
  expect(!(await pathExists(`${outDir}/blog.html`)), 'flat blog.html must be moved').toBeTruthy();
  expect(
    await pathExists(`${outDir}/blog/first-post/index.html`),
    'article page must use a clean URL',
  ).toBeTruthy();
});

test('ssgRender - a second run updates the canonical clean URL, not only the flat file', async () => {
  const { options, outDir } = await renderProject();
  const build = (about: string) => {
    const page = (body: string) =>
      new Response(body, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } });
    const app = createWinterCgApp();
    const served: Record<string, () => Response> = {
      '/': () => page('home'),
      '/about': () => page(about),
    };
    app.use('*', (request, next) => {
      const respond = served[new URL(request.url).pathname];
      return respond ? respond() : next();
    });
    return createMockBundle({ default: app });
  };

  await ssgRender(build('first'), options);
  expect(await readFile(join(outDir, 'about/index.html'), 'utf8')).toContain('first');

  await ssgRender(build('second'), options);
  const canonical = await readFile(join(outDir, 'about/index.html'), 'utf8');
  expect(canonical, 'the canonical URL must carry this run page').toContain('second');
  expect(canonical, 'the previous run page must be gone from the canonical URL').not.toContain(
    'first',
  );
  expect(
    await pathExists(join(outDir, 'about.html')),
    'no flat duplicate is left beside the canonical page',
  ).toBe(false);
});

test('ssgRender - a route that disappears between runs does not leave its page behind', async () => {
  const { options, outDir } = await renderProject();
  const build = (paths: string[]) => {
    const app = createWinterCgApp();
    app.use('*', (request, next) => {
      const path = new URL(request.url).pathname;
      return paths.includes(path)
        ? new Response(path, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } })
        : next();
    });
    return createMockBundle({
      default: app,
      routeInfo: paths.map((path) => ({
        path,
        tagName: 'page',
        isDynamic: false,
        paramNames: [],
      })),
    });
  };

  await ssgRender(build(['/', '/about', '/retired']), options);
  expect(await pathExists(join(outDir, 'retired/index.html')), 'first run writes it').toBe(true);

  await ssgRender(build(['/', '/about']), options);
  expect(
    await pathExists(join(outDir, 'retired/index.html')),
    'a route this run no longer renders must not survive',
  ).toBe(false);
  expect(await pathExists(join(outDir, 'about/index.html'))).toBe(true);
});

test('ssgRender - pruning never reaches outside the output directory', async () => {
  const { options, outDir } = await renderProject();
  const outside = join(options.root, 'outside');
  const build = () => {
    const app = createWinterCgApp();
    app.use('*', (request, next) =>
      new URL(request.url).pathname === '/' ? new Response('home') : next(),
    );
    return createMockBundle({
      default: app,
      routeInfo: [{ path: '/', tagName: 'index-page', isDynamic: false, paramNames: [] }],
    });
  };

  await ssgRender(build(), options);
  // A manifest that has been tampered with (or written by another tool) must
  // not become a delete-anything instruction.
  await writeFile(
    join(outDir, '.openelement/ssg-pages.json'),
    JSON.stringify({ version: SSG_OUTPUT_MANIFEST_VERSION, pages: [`${outside}/keep.html`] }),
    'utf8',
  );
  await mkdir(outside, { recursive: true });
  await writeFile(join(outside, 'keep.html'), 'keep', 'utf8');

  await ssgRender(build(), options);

  expect(
    await readFile(join(outside, 'keep.html'), 'utf8'),
    'a path outside the output directory is never deleted',
  ).toBe('keep');
});

test('ssgRender - an unusable previous output record fails the build closed', async () => {
  // S5-07: a present-but-unusable record (foreign version, not JSON, truncated
  // shape) used to read as "no pages recorded" — silently disabling the prune
  // so pages from a removed route stayed in the output tree while the build
  // reported success. The record's version stamp makes that distinction
  // explicit; every unusable shape must fail closed instead of falling open.
  const { options, outDir } = await renderProject();
  const app = createWinterCgApp();
  app.use('*', (request, next) => {
    const path = new URL(request.url).pathname;
    return path === '/' || path === '/about'
      ? new Response('page', { headers: { 'Content-Type': 'text/html; charset=UTF-8' } })
      : next();
  });
  const bundle = createMockBundle({ default: app });
  const recordPath = join(outDir, '.openelement/ssg-pages.json');
  await ssgRender(bundle, options);
  const record = JSON.parse(await readFile(recordPath, 'utf8')) as {
    version?: unknown;
    pages?: unknown;
  };
  expect(record.version, 'the written record carries the version the reader verifies').toEqual(
    SSG_OUTPUT_MANIFEST_VERSION,
  );
  expect(record.pages).toEqual(['about/index.html', 'index.html']);

  const unusable: ReadonlyArray<[string, string]> = [
    ['a foreign version', JSON.stringify({ version: SSG_OUTPUT_MANIFEST_VERSION + 1, pages: [] })],
    ['not JSON', '{ truncated'],
    [
      'a non-array pages field',
      JSON.stringify({ version: SSG_OUTPUT_MANIFEST_VERSION, pages: 'x' }),
    ],
  ];
  for (const [label, raw] of unusable) {
    await writeFile(recordPath, raw, 'utf8');
    const error = await assertRejectsIncludes(
      () => ssgRender(bundle, options),
      Error,
      'previous output record',
    );
    expect((error as { code?: string }).code, label).toEqual('OE_SSG_OUTPUT_MANIFEST_INVALID');
    expect(error.message, label).toContain(recordPath);
  }
});

test('ssgRender - the previous build island manifests are invalidated before the new set', async () => {
  // S5-07: page documents are pruned by the record while island manifests used
  // to survive a build forever. SSG owns the first half of a build's output
  // tree; the island post-process (which runs later) writes the current set,
  // and a build that never reaches that pass must not inherit the previous
  // build's per-page records.
  const { options, outDir } = await renderProject();
  const app = createWinterCgApp();
  app.use('*', (request, next) => {
    const path = new URL(request.url).pathname;
    return path === '/' || path === '/about'
      ? new Response('page', { headers: { 'Content-Type': 'text/html; charset=UTF-8' } })
      : next();
  });
  const bundle = createMockBundle({ default: app });
  const manifestDir = join(outDir, 'island-manifests');
  const stale = `page-${'0'.repeat(64)}.json`;
  const staleRecord = JSON.stringify({
    route: '/retired',
    islands: [],
    builtAt: '1970-01-01T00:00:00.000Z',
  });
  // Only the writer's own records: the namespace must disappear entirely, so
  // a build that ships no island manifest cannot leave the directory behind.
  await ssgRender(bundle, options);
  await mkdir(manifestDir, { recursive: true });
  await writeFile(join(manifestDir, stale), staleRecord);
  await ssgRender(bundle, options);
  expect(await pathExists(manifestDir), 'an empty island-manifests namespace stays absent').toEqual(
    false,
  );

  // A host file beside the records keeps its directory, and the stale record
  // still goes.
  await mkdir(manifestDir, { recursive: true });
  await writeFile(join(manifestDir, stale), staleRecord);
  await writeFile(join(manifestDir, 'host-note.json'), '{"keep":true}');
  await ssgRender(bundle, options);
  const remaining = (await readdir(manifestDir)).sort();
  expect(remaining, 'a removed route keeps no per-page manifest').not.toContain(stale);
  expect(remaining, 'a host file beside the manifests is never deleted').toContain(
    'host-note.json',
  );
});

test('ssgRender - hybrid pages (static GET + action) prerender and emit server artifacts (ADR-0120 amendment)', async () => {
  const { options, outDir } = await renderProject();
  const app = createWinterCgApp();
  const page = (body: string) =>
    new Response(`<html><body>${body}</body></html>`, {
      headers: { 'Content-Type': 'text/html; charset=UTF-8' },
    });
  const pages: Record<string, () => Response> = {
    '/': () => page('static home'),
    '/guestbook': () => page('guestbook'),
  };
  app.use('*', (request, next) => {
    const respond = pages[new URL(request.url).pathname];
    return respond ? respond() : next();
  });
  const bundle = createMockBundle({
    default: app,
    routeInfo: [
      { path: '/', tagName: 'index-page', isDynamic: false, paramNames: [] },
      {
        path: '/guestbook',
        tagName: 'guestbook-page',
        isDynamic: false,
        paramNames: [],
        hasAction: true,
      },
    ],
  });

  await ssgRender(bundle, options);

  // The hybrid route's GET is prerendered like any static page.
  expect(
    await pathExists(`${outDir}/guestbook/index.html`),
    'hybrid route GET must be prerendered',
  ).toBeTruthy();

  // dist/server IS emitted for a static+action-only project so POSTs do not
  // 404 in production; the manifest schema is unchanged and lists no
  // request-time routes (POST admission is method-based).
  const manifest = JSON.parse(await readFile(`${outDir}/server/server-manifest.json`, 'utf8'));
  expect(manifest).toEqual({ version: SERVER_MANIFEST_VERSION, requestTimeRoutes: [] });
  expect(
    await pathExists(`${outDir}/server/index.js`),
    'server entry must be emitted',
  ).toBeTruthy();
  // The admission table is empty: hybrid GET paths are NOT admitted to the
  // request-time server (they stay on the static artifact).
  const serverEntry = await readFile(`${outDir}/server/index.js`, 'utf8');
  expect(serverEntry).toContain('const requestTimePatterns = [\n\n];');
});

test('ssgRender - pure-static projects emit no server artifacts', async () => {
  const { options, outDir } = await renderProject();
  const bundle = createMockBundle();

  await ssgRender(bundle, options);

  expect(
    !(await pathExists(`${outDir}/server/server-manifest.json`)),
    'pure-static build must not emit a server manifest',
  ).toBeTruthy();
  expect(
    !(await pathExists(`${outDir}/server/index.js`)),
    'pure-static build must not emit a server entry',
  ).toBeTruthy();
});

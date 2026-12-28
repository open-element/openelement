/**
 * Regression coverage for the router-core review findings:
 * - C-01: `_layout.tsx` children replacement must not expand `$` patterns.
 * - R-09: layout middleware runs only for request-time (`render = 'dynamic'`)
 *   pages; static pages (including the build-time prerender) skip it and do
 *   not fail the build.
 * - R-10: a middleware throw AFTER `next()` still reaches the nearest
 *   `_error.tsx`; a layout render failure keeps its strict-ancestor scope.
 * - R-13: styled `/404` loader return/throw redirects behave like a normal GET.
 * - O-01/O-02 request path: export-list/re-exported head/render lowering and
 *   `_error.tsx` head receiving { status, error }.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, createLogger, createServer } from 'vite';
import { afterAll, expect, test } from 'vitest';
import { openElement } from '../src/vite/index.ts';

const tempRoots: string[] = [];
afterAll(async () => {
  for (const root of tempRoots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function project(files: Record<string, string>): Promise<string> {
  const parent = join(import.meta.dirname, '../../../www/.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'review-fix-'));
  tempRoots.push(root);
  await writeFile(join(root, 'package.json'), '{"type":"module","private":true}');
  for (const [path, source] of Object.entries(files)) {
    const file = join(root, path);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, source, 'utf8');
  }
  return root;
}

function configFor(root: string) {
  return {
    configFile: false as const,
    root,
    logLevel: 'silent' as const,
    customLogger: createLogger('error'),
    plugins: [openElement({ layout: false, tailwind: false })],
  };
}

async function withDev<T>(root: string, run: (base: string) => Promise<T>): Promise<T> {
  const server = await createServer({ ...configFor(root), server: { port: 0, host: '127.0.0.1' } });
  await server.listen();
  try {
    const address = server.httpServer!.address();
    if (!address || typeof address === 'string') throw Error('Missing address');
    return await run('http://127.0.0.1:' + address.port);
  } finally {
    await server.close();
  }
}

async function buildProduction(root: string): Promise<void> {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await build(configFor(root));
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
}

test('C-01: layout children keep $ replacement sequences intact in dev and static build', async () => {
  const root = await project({
    'app/routes/_layout.tsx':
      'export default function Layout({ children }: { children: string }) { return <div data-layout class="shell">{children}</div>; }\n',
    'app/routes/index.tsx':
      'export default function Home() { return <main data-home>{"A $\' B $$ C $& D ` E"}</main>; }\n',
  });
  const expected = "A $' B $$ C $&amp; D ` E";
  const dev = await withDev(root, async (base) => {
    const response = await fetch(base + '/');
    return { status: response.status, html: await response.text() };
  });
  expect(dev.status).toBe(200);
  expect(dev.html).toContain(expected);
  expect(dev.html).not.toContain('__OE_LAYOUT_CHILDREN__');
  expect(dev.html).toContain('data-layout');

  await buildProduction(root);
  const built = await readFile(join(root, 'dist-public/index.html'), 'utf8');
  expect(built).toContain(expected);
  expect(built).not.toContain('__OE_LAYOUT_CHILDREN__');
  expect(built).toContain('data-layout');
});

test('R-09: layout middleware runs only for dynamic pages (static/dynamic/mixed, dev + build)', async () => {
  const root = await project({
    'app/routes/_layout.tsx': `export const middleware = [async (_request: Request, next: () => Promise<Response>) => {\n  const response = await next();\n  response.headers.set('x-layout-mw', '1');\n  return response;\n}];\nexport default function Layout({ children }: { children: string }) { return <div data-layout>{children}</div>; }\n`,
    'app/routes/guarded/_layout.tsx': `export const middleware = [() => new Response('Forbidden', { status: 403 })];\nexport default function GuardedLayout({ children }: { children: string }) { return <section data-guarded>{children}</section>; }\n`,
    'app/routes/index.tsx':
      'export default function Home() { return <main data-home>static home</main>; }\n',
    'app/routes/dyn.tsx':
      'export const render = "dynamic";\nexport default function Dyn() { return <main data-dyn>dynamic page</main>; }\n',
    'app/routes/guarded/static.tsx':
      'export default function GuardedStatic() { return <main data-guarded-static>guarded static</main>; }\n',
    'app/routes/guarded/dyn.tsx':
      'export const render = "dynamic";\nexport default function GuardedDyn() { return <main data-guarded-dyn>guarded dynamic</main>; }\n',
  });
  const dev = await withDev(root, async (base) => {
    const read = async (path: string) => {
      const response = await fetch(base + path);
      return {
        status: response.status,
        header: response.headers.get('x-layout-mw'),
        html: await response.text(),
      };
    };
    return {
      home: await read('/'),
      dyn: await read('/dyn'),
      guardedStatic: await read('/guarded/static'),
      guardedDyn: await read('/guarded/dyn'),
    };
  });
  // Static pages are not request-time: the root layout middleware must not run.
  expect(dev.home.status).toBe(200);
  expect(dev.home.header).toBeNull();
  expect(dev.home.html).toContain('static home');
  expect(dev.home.html).toContain('data-layout');
  // Dynamic pages run the layout middleware.
  expect(dev.dyn.status).toBe(200);
  expect(dev.dyn.header).toBe('1');
  // A static page under a middleware that short-circuits stays 200: the
  // layout guard does not execute for it.
  expect(dev.guardedStatic.status).toBe(200);
  expect(dev.guardedStatic.header).toBeNull();
  expect(dev.guardedStatic.html).toContain('guarded static');
  expect(dev.guardedStatic.html).toContain('data-guarded');
  // The same guard does run for the dynamic sibling and short-circuits it.
  expect(dev.guardedDyn.status).toBe(403);
  expect(dev.guardedDyn.html).toContain('Forbidden');

  // Static build pre-renders the static pages without running layout
  // middleware; before the fix /guarded/static returned 403 during prerender
  // and failed the build.
  await buildProduction(root);
  const homeHtml = await readFile(join(root, 'dist-public/index.html'), 'utf8');
  expect(homeHtml).toContain('static home');
  const guardedStaticHtml = await readFile(
    join(root, 'dist-public/guarded/static/index.html'),
    'utf8',
  );
  expect(guardedStaticHtml).toContain('guarded static');
  expect(guardedStaticHtml).toContain('data-guarded');

  // Server-first handler: static GETs still skip layout middleware, dynamic
  // GETs run it.
  const builtServer = (await import(pathToFileURL(join(root, 'dist/server/index.js')).href)) as {
    openElementHandler?: (request: Request) => Promise<Response>;
    default?: (request: Request) => Promise<Response>;
  };
  const handler = builtServer.openElementHandler ?? builtServer.default;
  expect(typeof handler).toBe('function');
  const builtHome = await handler!(new Request('http://localhost/'));
  await builtHome.text();
  expect(builtHome.status).toBe(200);
  expect(builtHome.headers.get('x-layout-mw')).toBeNull();
  const builtDyn = await handler!(new Request('http://localhost/dyn'));
  await builtDyn.text();
  expect(builtDyn.status).toBe(200);
  expect(builtDyn.headers.get('x-layout-mw')).toBe('1');
}, 120_000);

test('R-10: middleware after next() reaches the nearest _error.tsx; layout failures keep their scope', async () => {
  const root = await project({
    'app/routes/_error.tsx':
      'export default function RootError({ status, error }: { status: number; error: unknown }) {\n  const message = error instanceof Error ? error.message : String(error);\n  return <main data-root-error>root-error:{status}:{message}</main>;\n}\n',
    'app/routes/index.tsx':
      'export default function Home() { return <main data-home>home</main>; }\n',
    'app/routes/loader.tsx':
      'export const render = "dynamic";\nexport const loader = async () => { throw new Error("loader boom"); };\nexport default function Loader() { return <main>loader</main>; }\n',
    'app/routes/mw-before.tsx':
      'export const render = "dynamic";\nexport const middleware = [async () => { throw new Error("mw-before boom"); }];\nexport default function Before() { return <main>before</main>; }\n',
    'app/routes/mw-after.tsx':
      'export const render = "dynamic";\nexport const middleware = [async (_request: Request, next: () => Promise<Response>) => { await next(); throw new Error("mw-after boom"); }];\nexport default function After() { return <main>after</main>; }\n',
    'app/routes/posts/_error.tsx':
      'export default function PostsError({ status, error }: { status: number; error: unknown }) {\n  const message = error instanceof Error ? error.message : String(error);\n  return <main data-posts-error>posts-error:{status}:{message}</main>;\n}\n',
    'app/routes/posts/_layout.tsx': `export const middleware = [async (request: Request, next: () => Promise<Response>) => {\n  const response = await next();\n  if (new URL(request.url).pathname === '/posts/layout-after') throw new Error('layout-mw-after boom');\n  return response;\n}];\nexport default function PostsLayout({ children }: { children: string }) { return <section data-posts-layout>{children}</section>; }\n`,
    'app/routes/posts/after.tsx':
      'export const render = "dynamic";\nexport const middleware = [async (_request: Request, next: () => Promise<Response>) => { await next(); throw new Error("page-mw-after boom"); }];\nexport default function PostsAfter() { return <main data-posts-after>posts after</main>; }\n',
    'app/routes/posts/layout-after.tsx':
      'export const render = "dynamic";\nexport default function PostsLayoutAfter() { return <main data-posts-layout-after>posts layout after</main>; }\n',
    'app/routes/admin/_error.tsx':
      'export default function AdminError({ status, error }: { status: number; error: unknown }) {\n  const message = error instanceof Error ? error.message : String(error);\n  return <main data-admin-error>admin-error:{status}:{message}</main>;\n}\n',
    'app/routes/admin/_layout.tsx': `export default function AdminLayout({ children }: { children: string }) {\n  const explode = (() => {\n    throw new Error('admin layout render boom');\n  })();\n  return <section data-admin-layout>{children}</section>;\n}\n`,
    'app/routes/admin/boom.tsx':
      'export const render = "dynamic";\nexport default function AdminBoom() { return <main data-admin-boom>boom</main>; }\n',
    'app/routes/ops/_error.tsx':
      'export default function OpsError({ status, error }: { status: number; error: unknown }) {\n  const message = error instanceof Error ? error.message : String(error);\n  return <main data-ops-error>ops-error:{status}:{message}</main>;\n}\n',
    'app/routes/ops/_layout.tsx': `export const middleware = [async (request: Request, next: () => Promise<Response>) => {\n  const response = await next();\n  if (new URL(request.url).pathname === '/ops/page') throw new Error('admin-mw-after boom');\n  return response;\n}];\nexport default function OpsLayout({ children }: { children: string }) { return <section data-ops-layout>{children}</section>; }\n`,
    'app/routes/ops/page.tsx':
      'export const render = "dynamic";\nexport default function OpsPage() { return <main data-ops-page>ops page</main>; }\n',
  });
  const results = await withDev(root, async (base) => {
    const read = async (path: string) => {
      const response = await fetch(base + path);
      return { status: response.status, html: await response.text() };
    };
    return {
      loader: await read('/loader'),
      mwBefore: await read('/mw-before'),
      mwAfter: await read('/mw-after'),
      postsAfter: await read('/posts/after'),
      postsLayoutAfter: await read('/posts/layout-after'),
      opsPage: await read('/ops/page'),
      adminBoom: await read('/admin/boom'),
    };
  });

  // Controls: loader and pre-next middleware failures already reached root.
  expect(results.loader.status).toBe(500);
  expect(results.loader.html).toContain('root-error:500:loader boom');
  expect(results.mwBefore.status).toBe(500);
  expect(results.mwBefore.html).toContain('root-error:500:mw-before boom');

  // The middleware-after-next failure now reaches root `_error.tsx` instead
  // of the built-in 500 page.
  expect(results.mwAfter.status).toBe(500);
  expect(results.mwAfter.html).toContain('root-error:500:mw-after boom');
  expect(results.mwAfter.html).not.toContain('<h1>500</h1>');

  // Nearest boundary wins: the /posts subtree boundary catches both a page
  // middleware after-next throw and a layout middleware after-next throw.
  expect(results.postsAfter.status).toBe(500);
  expect(results.postsAfter.html).toContain('posts-error:500:page-mw-after boom');
  expect(results.postsAfter.html).not.toContain('root-error');
  expect(results.postsLayoutAfter.status).toBe(500);
  expect(results.postsLayoutAfter.html).toContain('posts-error:500:layout-mw-after boom');
  expect(results.postsLayoutAfter.html).not.toContain('root-error');

  // After-next layout middleware uses the nearest boundary (/ops/_error).
  expect(results.opsPage.status).toBe(500);
  expect(results.opsPage.html).toContain('ops-error:500:admin-mw-after boom');
  expect(results.opsPage.html).not.toContain('root-error');

  // A layout RENDER failure still skips the same-directory boundary and goes
  // to the strict ancestor: failedLayoutScope attribution is preserved.
  expect(results.adminBoom.status).toBe(500);
  expect(results.adminBoom.html).toContain('root-error:500:admin layout render boom');
  expect(results.adminBoom.html).not.toContain('data-admin-error');
}, 120_000);

test('R-13: styled 404 loader return/throw redirect matches the normal GET contract', async () => {
  const root = await project({
    'app/routes/index.tsx':
      'export default function Home() { return <main data-home>home</main>; }\n',
    'app/routes/404.tsx': `import { redirect } from '@openelement/router';\nexport const render = 'dynamic';\nexport const loader = async (context: { request: Request }) => {\n  const path = new URL(context.request.url).pathname;\n  if (path === '/missing-return') return redirect('/login');\n  if (path === '/missing-throw') throw redirect('/login');\n  if (path === '/missing-unsafe-return') return new Response(null, { status: 302, headers: { Location: '//evil.example/steal' } });\n  if (path === '/missing-unsafe-throw') throw new Response(null, { status: 302, headers: { Location: '//evil.example/steal' } });\n  return {};\n};\nexport default function NotFound() {\n  return <main data-404>not-found-page</main>;\n}\n`,
  });
  const read = async (base: string, path: string) => {
    const response = await fetch(base + path, { redirect: 'manual' });
    return {
      status: response.status,
      location: response.headers.get('location'),
      html: await response.text(),
    };
  };
  const dev = await withDev(root, async (base) => ({
    normal: await read(base, '/missing'),
    returned: await read(base, '/missing-return'),
    thrown: await read(base, '/missing-throw'),
    unsafeReturn: await read(base, '/missing-unsafe-return'),
    unsafeThrow: await read(base, '/missing-unsafe-throw'),
  }));
  expect(dev.normal.status).toBe(404);
  expect(dev.normal.html).toContain('not-found-page');
  expect(dev.returned.status).toBe(302);
  expect(dev.returned.location).toBe('/login');
  expect(dev.thrown.status).toBe(302);
  expect(dev.thrown.location).toBe('/login');
  // Unsafe 3xx Responses fail closed: no Location, no attacker host, still a
  // 404 page/status (the fallback itself never 500s).
  for (const unsafe of [dev.unsafeReturn, dev.unsafeThrow]) {
    expect(unsafe.status).toBe(404);
    expect(unsafe.location).toBeNull();
    expect(unsafe.html).not.toContain('evil.example');
  }

  await buildProduction(root);
  const builtServer = (await import(pathToFileURL(join(root, 'dist/server/index.js')).href)) as {
    openElementHandler?: (request: Request) => Promise<Response>;
    default?: (request: Request) => Promise<Response>;
  };
  const handler = builtServer.openElementHandler ?? builtServer.default;
  expect(typeof handler).toBe('function');
  const builtReturned = await handler!(new Request('http://localhost/missing-return'));
  await builtReturned.text();
  expect(builtReturned.status).toBe(302);
  expect(builtReturned.headers.get('location')).toBe('/login');
  const builtThrown = await handler!(new Request('http://localhost/missing-throw'));
  await builtThrown.text();
  expect(builtThrown.status).toBe(302);
  expect(builtThrown.headers.get('location')).toBe('/login');
  const builtNormal = await handler!(new Request('http://localhost/missing'));
  expect(builtNormal.status).toBe(404);
  expect(await builtNormal.text()).toContain('not-found-page');
}, 120_000);

test('O-01/O-02 request path: export-list head/render and _error head context', async () => {
  const root = await project({
    'app/routes/_head-data.ts': "export const head = { title: 'Re-exported head' };\n",
    'app/routes/_mode.ts': "export const render = 'dynamic';\n",
    'app/routes/_error.tsx': `const head = ({ status, error }: { status: number; error: unknown }) => ({ title: 'Boundary list ' + status + ' ' + String((error as Error)?.message ?? error) });\nexport { head };\nexport default function RootError({ status, error }: { status: number; error: unknown }) {\n  const message = error instanceof Error ? error.message : String(error);\n  return <main data-root-error>root-error:{status}:{message}</main>;\n}\n`,
    'app/routes/index.tsx':
      "export { head } from './_head-data';\nexport default function Home() { return <main data-home>home</main>; }\n",
    'app/routes/local.tsx':
      "const head = { title: 'Local list head' };\nexport { head };\nexport default function Local() { return <main data-local>local</main>; }\n",
    'app/routes/render.tsx':
      "export { render } from './_mode';\nexport default function RenderPage() { return <main data-render>rendered</main>; }\n",
    'app/routes/local-render.tsx': `const render = 'dynamic';\nconst middleware = [async (_request: Request, next: () => Promise<Response>) => {\n  const response = await next();\n  response.headers.set('x-local-render', '1');\n  return response;\n}];\nexport { render, middleware };\nexport default function LocalRender() { return <main data-local-render>local render</main>; }\n`,
    'app/routes/boom.tsx':
      'export const render = "dynamic";\nexport const loader = async () => { throw new Error("boom list"); };\nexport default function Boom() { return <main>boom</main>; }\n',
  });
  const dev = await withDev(root, async (base) => {
    const page = async (path: string) => {
      const response = await fetch(base + path);
      const html = await response.text();
      return {
        status: response.status,
        title: html.match(/<title>([^<]*)<\/title>/)?.[1] ?? null,
        header: response.headers.get('x-local-render'),
        html,
      };
    };
    return {
      reexport: await page('/'),
      local: await page('/local'),
      render: await page('/render'),
      localRender: await page('/local-render'),
      boom: await page('/boom'),
    };
  });
  expect(dev.reexport.status).toBe(200);
  expect(dev.reexport.title).toBe('Re-exported head');
  expect(dev.local.status).toBe(200);
  expect(dev.local.title).toBe('Local list head');
  expect(dev.render.status).toBe(200);
  expect(dev.render.html).toContain('data-render');
  expect(dev.localRender.status).toBe(200);
  expect(dev.localRender.header).toBe('1');
  expect(dev.localRender.html).toContain('data-local-render');
  expect(dev.boom.status).toBe(500);
  expect(dev.boom.title).toBe('Boundary list 500 boom list');
  expect(dev.boom.html).toContain('data-root-error');
}, 120_000);

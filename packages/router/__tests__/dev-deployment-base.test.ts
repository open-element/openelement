/**
 * O7/R-11 dev: under `base: '/sub/'`, Vite's base middleware strips the prefix
 * from `req.url` before application middleware. Native framework mode must
 * still give loaders and API handlers the public URL while route matching
 * stays route-relative.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';
import { afterAll, expect, test, vi } from 'vitest';
import { openElement } from '../src/vite/index.ts';
import { listenDevServer, type ServerHandle } from './request-time-parity-testlib.ts';

const roots: string[] = [];
const handles: ServerHandle[] = [];
afterAll(async () => {
  for (const handle of handles.splice(0)) await handle.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

test('native dev under a deployment base keeps public loader and API URLs', async () => {
  const fixtures = join(import.meta.dirname, '../__test_fixtures__');
  mkdirSync(fixtures, { recursive: true });
  const root = mkdtempSync(join(fixtures, 'dev-base-'));
  roots.push(root);
  mkdirSync(join(root, 'app/routes/api/item'), { recursive: true });
  mkdirSync(join(root, 'node_modules/@openelement'), { recursive: true });
  symlinkSync('../../../..', join(root, 'node_modules/@openelement/router'), 'dir');
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'dev-base-fixture', private: true, type: 'module' }),
  );
  writeFileSync(
    join(root, 'app/routes/index.tsx'),
    `export function loader(context: { request: Request; url: URL; searchParams: URLSearchParams }) {
  return {
    path: context.url.pathname,
    requestUrl: context.request.url,
    q: context.searchParams.get('q') ?? 'none',
  };
}
export default function Home({ data }: { data: { path: string; requestUrl: string; q: string } }) {
  return <main data-home>{data.path + '|' + data.requestUrl + '|' + data.q}</main>;
}
`,
  );
  writeFileSync(
    join(root, 'app/routes/api/item/[id].ts'),
    `export default {
  GET: (
    request: Request,
    context: {
      url: URL;
      params: Record<string, string>;
      searchParams: URLSearchParams;
    },
  ) =>
    Response.json({
      requestUrl: request.url,
      contextUrl: context.url.href,
      path: context.url.pathname,
      q: context.searchParams.get('q'),
      params: context.params,
    }),
};
`,
  );

  const previousCwd = process.cwd();
  const previousNodeEnv = process.env.NODE_ENV;
  process.chdir(root);
  process.env.NODE_ENV = 'development';
  try {
    const server = await createServer({
      root,
      base: '/sub/',
      logLevel: 'silent',
      configFile: false,
      oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
      server: { middlewareMode: true, ws: false },
      plugins: openElement({ routesDir: 'app/routes', islandsDir: 'app/components' }),
    });
    const handle = await listenDevServer(server);
    handles.push(handle);

    const page = await fetch(`${handle.base}/sub/?q=hi`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain(`/sub/|${handle.base}/sub/?q=hi|hi`);

    const api = await fetch(`${handle.base}/sub/api/item/42?q=1`);
    expect(api.status).toBe(200);
    expect(await api.json()).toEqual({
      requestUrl: `${handle.base}/sub/api/item/42?q=1`,
      contextUrl: `${handle.base}/sub/api/item/42?q=1`,
      path: '/sub/api/item/42',
      q: '1',
      params: { id: '42' },
    });
  } finally {
    process.chdir(previousCwd);
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
}, 120_000);

test('native dev under a deployment base matches page errors and prefixes the recovery client', async () => {
  const fixtures = join(import.meta.dirname, '../__test_fixtures__');
  mkdirSync(fixtures, { recursive: true });
  const root = mkdtempSync(join(fixtures, 'dev-base-error-'));
  roots.push(root);
  mkdirSync(join(root, 'app/routes'), { recursive: true });
  mkdirSync(join(root, 'node_modules/@openelement'), { recursive: true });
  symlinkSync('../../../..', join(root, 'node_modules/@openelement/router'), 'dir');
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'dev-base-error-fixture', private: true, type: 'module' }),
  );
  const routeFile = join(root, 'app/routes/index.tsx');
  writeFileSync(routeFile, `export default function Home() { return <main>base home</main>; }\n`);

  const previousCwd = process.cwd();
  const previousNodeEnv = process.env.NODE_ENV;
  process.chdir(root);
  process.env.NODE_ENV = 'development';
  try {
    const server = await createServer({
      root,
      base: '/sub/',
      logLevel: 'silent',
      configFile: false,
      oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
      server: { middlewareMode: true, ws: false },
      plugins: openElement({ routesDir: 'app/routes', islandsDir: 'app/components' }),
    });
    const handle = await listenDevServer(server);
    handles.push(handle);

    const ready = await fetch(`${handle.base}/sub/`);
    expect(ready.status).toBe(200);
    await ready.text();

    const loadSpy = vi.spyOn(server, 'ssrLoadModule');
    writeFileSync(routeFile, `export default function Home() {\n  return <main><h1>broken;\n}\n`);
    let matched: { status: number; body: string } | undefined;
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const loadsBefore = loadSpy.mock.calls.length;
      const response = await fetch(`${handle.base}/sub/`, {
        headers: { accept: 'text/html' },
      });
      const loadsAfter = loadSpy.mock.calls.length;
      const body = await response.text();
      if (response.status === 500 && body.includes('OEC9000') && loadsBefore === loadsAfter) {
        matched = { status: response.status, body };
        break;
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
    }
    expect(matched, 'base-stripped route path matches the dev page error').toBeDefined();
    expect(matched!.status).toEqual(500);
    expect(matched!.body).toContain('OEC9000');
    expect(matched!.body).toContain(
      '<script type="module" src="/sub/client/open-page-hmr.js"></script>',
    );
    expect(matched!.body).not.toContain('/sub/sub/');
  } finally {
    process.chdir(previousCwd);
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
}, 120_000);

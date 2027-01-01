import { expect, test } from 'vitest';
import { mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createBuilder } from 'vite';
import { httpApp } from '../src/vite/http.ts';
import type { BuildLedger } from '../src/types.ts';
import {
  createStaticServerHandler,
  resolveStaticFile,
  serveStatic,
} from '../src/cli/static-serve.ts';
import { buildMiniApp, createTempRoot, removeTempRoot, writeMiniApp } from './test-app.ts';

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

test('build emits per-page SSR HTML, islands, CSS, ledger, virtual routes, and view transition asset', async () => {
  const root = await createTempRoot('oe-build-');
  try {
    await writeMiniApp(root, { include404: true });
    let adapterLedger: BuildLedger | null = null;
    let adapterOutDir: string | null = null;
    const ledger = await buildMiniApp(root, {
      viewTransitions: true,
      adapters: [
        {
          name: 'test-adapter',
          virtualRoutes: () => [
            {
              path: '/virtual',
              html: '<main><h1>Virtual</h1></main>',
              head: { title: 'Virtual page' },
            },
          ],
          onBuildComplete(value, outDir) {
            adapterLedger = value;
            adapterOutDir = outDir;
          },
        },
      ],
    });
    expect(adapterLedger).toBe(ledger);
    expect(adapterOutDir).toBe(path.join(root, 'dist-public'));

    const distPublic = path.join(root, 'dist-public');
    const home = await readFile(path.join(distPublic, 'index.html'), 'utf8');
    const about = await readFile(path.join(distPublic, 'about/index.html'), 'utf8');
    const virtual = await readFile(path.join(distPublic, 'virtual/index.html'), 'utf8');
    const notFound = await readFile(path.join(distPublic, '404.html'), 'utf8');
    expect(await exists(path.join(distPublic, 'robots.txt'))).toBe(true);

    expect(home).toContain('<title>Home title</title>');
    expect(home).toContain('<meta name="color-scheme" content="light dark">');
    expect(home).toMatch(/<my-counter[^>]*data-oe-ssr/);
    expect(home).toContain('<live-timer data-oe-activate="only"></live-timer>');
    const cssMatch =
      /<link rel="stylesheet" href="(\/client\/assets\/my-counter-[^"]+\.css)">/.exec(home);
    expect(cssMatch).not.toBeNull();
    expect(await exists(path.join(distPublic, cssMatch![1]!.slice(1)))).toBe(true);
    const loaderMatch =
      /<script type="module" src="(\/client\/assets\/oe-island-loader-[^"]+\.js)"/.exec(home);
    expect(loaderMatch).not.toBeNull();
    expect(await exists(path.join(distPublic, loaderMatch![1]!.slice(1)))).toBe(true);
    const registryMatch = /data-oe-islands="([^"]+)"/.exec(home);
    expect(registryMatch).not.toBeNull();
    const registry = JSON.parse(registryMatch![1]!.replaceAll('&quot;', '"')) as Record<
      string,
      string
    >;
    expect(registry['my-counter']).toMatch(/^\/client\/assets\/my-counter-[^"]+\.js$/);
    expect(registry['live-timer']).toMatch(/^\/client\/assets\/live-timer-[^"]+\.js$/);
    for (const url of [registry['my-counter']!, registry['live-timer']!]) {
      expect(await exists(path.join(distPublic, url.slice(1)))).toBe(true);
    }
    expect(home).not.toContain('oe-form-enhance');

    expect(about).not.toContain('<script');
    expect(about).not.toContain('my-counter');
    expect(about).toContain('<title>About</title>');
    expect(about).toContain('<main><h1>About</h1>');
    expect(about).toContain('<link rel="stylesheet" href="/client/assets/oe-view-transition.css">');
    expect(await exists(path.join(distPublic, 'client/assets/oe-view-transition.css'))).toBe(true);

    expect(virtual).toContain('<title>Virtual page</title>');
    expect(virtual).toContain('<main><h1>Virtual</h1></main>');
    expect(notFound).toContain('<h1>404</h1>');

    const homeLedger = ledger.pages.find((page) => page.path === '/');
    const aboutLedger = ledger.pages.find((page) => page.path === '/about');
    const virtualLedger = ledger.pages.find((page) => page.path === '/virtual');
    expect(homeLedger).toBeDefined();
    expect(homeLedger!.htmlFile).toBe('index.html');
    expect(homeLedger!.islands).toEqual(['my-counter', 'live-timer']);
    expect(homeLedger!.javascriptBytes).toBeGreaterThan(0);
    expect(homeLedger!.javascriptGzipBytes).toBeGreaterThan(0);
    expect(homeLedger!.javascriptGzipBytes).toBeLessThanOrEqual(homeLedger!.javascriptBytes);
    expect(homeLedger!.unresolvedScripts).toEqual([]);
    expect(aboutLedger).toBeDefined();
    expect(aboutLedger!.htmlFile).toBe('about/index.html');
    expect(aboutLedger!.islands).toEqual([]);
    expect(aboutLedger!.javascriptBytes).toBe(0);
    expect(aboutLedger!.javascriptGzipBytes).toBe(0);
    expect(aboutLedger!.unresolvedScripts).toEqual([]);
    expect(virtualLedger).toBeDefined();
    expect(virtualLedger!.htmlFile).toBe('virtual/index.html');
  } finally {
    await removeTempRoot(root);
  }
});

test('httpApp builds a WinterCG server and prerenders only exact Cache-Control: public routes', async () => {
  const root = await createTempRoot('oe-http-');
  try {
    await mkdir(path.join(root, 'public'), { recursive: true });
    await writeFile(path.join(root, 'public/app.css'), 'body { color: red; }\n');
    await writeFile(
      path.join(root, 'server.ts'),
      `import { createRouteMiddleware } from '@openelement/router/http';

const page = (title: string, cacheControl: string) =>
  new Response(
    \`<!doctype html><html lang="en"><head><title>\${title}</title></head><body><main><h1>\${title}</h1></main></body></html>\`,
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': cacheControl } },
  );

const routes = createRouteMiddleware([
  { path: '/', handlers: { GET: () => page('Root', 'public') } },
  { path: '/dynamic', handlers: { GET: () => page('Dynamic', 'no-store') } },
  { path: '/api/hello', handlers: { GET: () => Response.json({ hello: true }) } },
]);

export default function fetchHandler(request: Request): Promise<Response> {
  return routes(request, async () => new Response('Not Found', { status: 404 }));
}
`,
    );
    const builder = await createBuilder({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [httpApp({ server: 'server.ts', prerender: ['/'] })],
    });
    await builder.buildApp();
    const distPublic = path.join(root, 'dist-public');
    expect(await exists(path.join(root, 'dist/server/index.js'))).toBe(true);
    expect(await exists(path.join(distPublic, 'index.html'))).toBe(true);
    expect(await exists(path.join(distPublic, 'app.css'))).toBe(true);
    expect(await exists(path.join(distPublic, 'dynamic/index.html'))).toBe(false);
    expect(await exists(path.join(root, 'dist/server/app.css'))).toBe(false);

    const module = (await import(
      /* @vite-ignore */ `${pathToFileURL(path.join(root, 'dist/server/index.js')).href}?t=${Date.now()}`
    )) as { default: (request: Request) => Promise<Response> };
    const handler = module.default;
    const rootResponse = await handler(new Request('http://localhost/'));
    expect(rootResponse.status).toBe(200);
    expect(await rootResponse.text()).toContain('<h1>Root</h1>');
    const apiResponse = await handler(new Request('http://localhost/api/hello'));
    expect(await apiResponse.json()).toEqual({ hello: true });
    const missing = await handler(new Request('http://localhost/missing'));
    expect(missing.status).toBe(404);
    const prerendered = await readFile(path.join(distPublic, 'index.html'), 'utf8');
    expect(prerendered).toContain('<h1>Root</h1>');
  } finally {
    await removeTempRoot(root);
  }
});

test('static-serve resolves real files, blocks .. traversal and symlink escapes, and delegates dynamic requests', async () => {
  const root = await createTempRoot('oe-static-');
  try {
    const distPublic = path.join(root, 'dist-public');
    await mkdir(path.join(distPublic, 'about'), { recursive: true });
    await writeFile(path.join(distPublic, 'index.html'), '<h1>Index</h1>');
    await writeFile(path.join(distPublic, 'about/index.html'), '<h1>About static</h1>');
    const secret = path.join(root, 'secret.txt');
    await writeFile(secret, 'TOP-SECRET');
    await mkdir(path.join(root, 'outside'), { recursive: true });
    const outside = path.join(root, 'outside/secret.txt');
    await writeFile(outside, 'OUTSIDE-SECRET');
    await symlink(outside, path.join(distPublic, 'link.txt'));

    const aboutLookup = await resolveStaticFile(distPublic, '/about/');
    expect(aboutLookup.kind).toBe('file');
    if (aboutLookup.kind === 'file') {
      expect(aboutLookup.file).toBe(path.join(await realpathPath(distPublic), 'about/index.html'));
    }
    expect((await resolveStaticFile(distPublic, '/../secret.txt')).kind).toBe('error');
    expect((await resolveStaticFile(distPublic, '/%2e%2e/secret.txt')).kind).toBe('error');
    expect((await resolveStaticFile(distPublic, '/link.txt')).kind).toBe('error');

    const home = await serveStatic(distPublic, '/');
    expect(home?.status).toBe(200);
    expect(home?.headers.get('content-type')).toContain('text/html');
    expect(await home?.text()).toBe('<h1>Index</h1>');

    const about = await serveStatic(distPublic, '/about');
    expect(await about?.text()).toBe('<h1>About static</h1>');

    const traversal = await serveStatic(distPublic, '/../secret.txt');
    expect(traversal?.status).toBeGreaterThanOrEqual(400);
    expect(await traversal?.text()).not.toContain('TOP-SECRET');

    const symlinkEscape = await serveStatic(distPublic, '/link.txt');
    expect(symlinkEscape?.status).toBe(403);
    expect(await symlinkEscape?.text()).not.toContain('OUTSIDE-SECRET');
    expect(await serveStatic(distPublic, '/missing')).toBeNull();

    const mixed = createStaticServerHandler({
      distPublic,
      fetchHandler: (request) =>
        new Response(`dynamic:${new URL(request.url).pathname}:${request.method}`),
    });
    const staticResponse = await mixed(new Request('http://localhost/about/'));
    expect(await staticResponse.text()).toBe('<h1>About static</h1>');
    const dynamicResponse = await mixed(new Request('http://localhost/dynamic'));
    expect(await dynamicResponse.text()).toBe('dynamic:/dynamic:GET');
    const postResponse = await mixed(
      new Request('http://localhost/about', { method: 'POST', body: 'x=1' }),
    );
    expect(await postResponse.text()).toBe('dynamic:/about:POST');
    const blocked = await mixed(new Request('http://localhost/link.txt'));
    expect(blocked.status).toBe(403);
  } finally {
    await removeTempRoot(root);
  }
});

async function realpathPath(dir: string): Promise<string> {
  const info = await stat(dir);
  expect(info.isDirectory()).toBe(true);
  return (await import('node:fs/promises')).realpath(dir);
}

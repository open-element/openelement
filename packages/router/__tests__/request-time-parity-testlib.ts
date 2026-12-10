/** Shared request-time fixtures and loopback dev/build servers. */

import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer as createNodeServer } from 'node:http';
import { afterAll, beforeAll, expect } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { ViteDevServer } from 'vite';

export const fixtureDir = join(import.meta.dirname!, '../../../tests/fixtures/router-request-time');
const serverEntryPath = join(fixtureDir, 'dist/server/index.js');

export type ServerHandle = { base: string; close: () => Promise<void> };

export type ParityServers = { dev: ServerHandle; build: ServerHandle };

async function bootBuildServer(): Promise<ServerHandle> {
  const entry = await import(pathToFileURL(serverEntryPath).href);
  const handle = entry.default as (event: { req: Request }) => Promise<Response>;
  // The same node:http ↔ fetch adapter the start CLI uses in production
  // (packages/router/src/internal/node-http.ts) — the oracle pins semantic
  // parity, so the harness bridge must be the shipped one.
  const { serveFetch } = await import('../src/internal/node-http.ts');
  const server = serveFetch({
    hostname: '127.0.0.1',
    port: 0,
    handler: (request) => handle({ req: request }),
  });
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const addr = server.address() as { port: number };
  return {
    base: `http://127.0.0.1:${addr.port}`,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

export async function bootDevServer(appRoot = fixtureDir): Promise<ServerHandle> {
  // The dev (hono) SSR entry imports the ADR-0044 customElements polyfill as
  // its first module (plugin.ts virtual:open-ssr-polyfill) so the dev SSR
  // runtime always has customElements defined on every route.
  const { createServer } = await import('vite');
  // The plugin scans routes relative to the process cwd, so boot from the
  // fixture directory — the dev command runs from the app root, and the tests
  // mirror that shape.
  const previousCwd = process.cwd();
  process.chdir(appRoot);
  let server;
  try {
    server = await createServer({
      root: appRoot,
      logLevel: 'silent',
      // Vite's errorMiddleware in middlewareMode logs and calls plain next()
      // (the parent app owns error responses), which would turn an out-of-app
      // throw (a failing fetch middleware) into the wrapper's 404 instead of
      // the 500 a real `vite dev` server answers. Register the same
      // error-to-500 mapping a standalone dev server gets from Vite's overlay
      // error middleware, so dev/build parity is asserted on the real
      // semantic: a contained 500.
      plugins: [
        {
          name: 'open-test:error-to-500',
          configureServer(errorServer) {
            return () => {
              errorServer.middlewares.use(
                (
                  error: unknown,
                  _req: unknown,
                  response: { statusCode: number; end: (body: string) => void },
                  _next: unknown,
                ) => {
                  console.error('[dev] request error:', error);
                  response.statusCode = 500;
                  response.end('Internal Server Error');
                },
              );
            };
          },
        },
      ],
      // Vite probes wildcard addresses before binding its standalone server,
      // even when `host` is loopback. Run the exact Hono/Vite middleware stack
      // behind our own loopback-only server so this contract remains safe in
      // restricted CI and local adversarial runs (#1147).
      server: { middlewareMode: true, ws: false },
    });
  } finally {
    process.chdir(previousCwd);
  }
  return listenDevServer(server);
}

async function listenDevServer(server: ViteDevServer): Promise<ServerHandle> {
  const httpServer = createNodeServer((request, response) => {
    server.middlewares(request, response, (error: unknown) => {
      response.statusCode = error ? 500 : 404;
      response.end(error instanceof Error ? error.message : 'Not Found');
    });
  });
  try {
    await new Promise<void>((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(0, '127.0.0.1', resolve);
    });
  } catch (error) {
    await server.close();
    throw error;
  }
  const address = httpServer.address();
  expect(
    address && typeof address === 'object',
    'vite dev server did not bind a port',
  ).toBeTruthy();
  expect(address.address, 'vite dev server must stay on loopback').toEqual('127.0.0.1');
  return {
    base: `http://127.0.0.1:${address.port}`,
    close: async () => {
      try {
        await new Promise<void>((resolve, reject) => {
          httpServer.close((error) => (error ? reject(error) : resolve()));
          // A failed streaming probe can leave a request waiting for its producer.
          httpServer.closeAllConnections();
        });
      } finally {
        await server.close();
      }
    },
  };
}

export function formBody(fields: Record<string, string>): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields),
    redirect: 'manual',
  };
}

/** Builds the fixture on demand, then boots the build door and the dev door. */
export async function startParityServers(): Promise<ParityServers> {
  // The fixture dist is not committed, and the coverage/test gates run
  // before any build gate, so this builds it on demand. It builds
  // unconditionally: "the entry exists" is not evidence that it matches the
  // sources around it, and a stale entry makes the suite assert a past build
  // while reporting on the working tree (2026-09-17: a fixture dist and a
  // shadowing node_modules copy each hid the same stale codegen).
  //
  // The build runs with NODE_ENV removed. Vitest sets NODE_ENV=test for its
  // workers, and Vite derives the SSR bundle's `import.meta.env.PROD` from
  // the ambient NODE_ENV — inheriting it inlined `PROD=false` into the
  // generated server entry, so the fixture left on disk answered with
  // development error details. The e2e suite serves the same dist, and its
  // production-scrubbing assertion then failed on every engine: the
  // intermittent full-suite failure (one per engine) was this unit test
  // rewriting the shared artifact in test semantics. Build with the
  // documented environment (no NODE_ENV), so the artifact this suite
  // validates against dev is the production build the e2e suite runs on.
  const buildEnv = { ...process.env };
  delete buildEnv.NODE_ENV;
  const fixtureBuild = spawnSync(
    'pnpm',
    ['--dir', 'tests/fixtures/router-request-time', 'run', 'build'],
    {
      cwd: join(fixtureDir, '../../..'),
      env: buildEnv,
      stdio: 'inherit',
    },
  );
  if ((fixtureBuild.status ?? -1) !== 0) throw new Error('fixture build failed');
  const build = await bootBuildServer();
  const dev = await bootDevServer();
  return { dev, build };
}

export const I18N = { locales: ['en', 'zh'], defaultLocale: 'en' };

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

/** Boot lazily so URL parity can capture the first startup log. */
export function useLocalizedDevApp(name: string, api: Record<string, string>) {
  let root: string;
  let handle: ServerHandle | undefined;
  let previousCwd: string | undefined;
  beforeAll(() => {
    const fixtures = join(import.meta.dirname, '../__test_fixtures__');
    mkdirSync(fixtures, { recursive: true });
    root = mkdtempSync(join(fixtures, name + '-'));
    for (const dir of ['app/routes/docs', 'app/routes/api', 'node_modules/@openelement']) {
      mkdirSync(join(root, dir), { recursive: true });
    }
    writeFileSync(join(root, 'app/routes/index.tsx'), HOME_ROUTE);
    writeFileSync(join(root, 'app/routes/docs/index.tsx'), DOCS_ROUTE);
    writeFileSync(join(root, 'app/routes/404.tsx'), NOT_FOUND_ROUTE);
    writeFileSync(join(root, 'app/layout.tsx'), LAYOUT);
    for (const [file, source] of Object.entries(api)) {
      writeFileSync(join(root, 'app/routes/api', file), source);
    }
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: name + '-fixture', private: true, type: 'module' }),
    );
    // The generated entry resolves the Router by package name from the fixture.
    symlinkSync('../../../..', join(root, 'node_modules/@openelement/router'), 'dir');
  });

  afterAll(async () => {
    try {
      await handle?.close();
    } finally {
      if (previousCwd !== undefined) process.chdir(previousCwd);
      if (root) rmSync(root, { recursive: true, force: true });
    }
  });

  return async function bootDev(): Promise<ServerHandle> {
    if (handle) return handle;
    const { openElement } = await import('../src/vite/app-vite.ts');
    const { createServer } = await import('vite');
    previousCwd = process.cwd();
    process.chdir(root);
    // Vite resolves import.meta.env.DEV during configuration.
    const ambientNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      const server = await createServer({
        root,
        logLevel: 'silent',
        configFile: false,
        oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
        server: { middlewareMode: true, ws: false },
        plugins: openElement({ routesDir: 'app/routes', islandsDir: 'app/islands', i18n: I18N }),
      });
      handle = await listenDevServer(server);
      return handle;
    } catch (error) {
      process.chdir(previousCwd);
      throw error;
    } finally {
      if (ambientNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = ambientNodeEnv;
    }
  };
}

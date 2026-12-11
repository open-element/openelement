/** Shared request-time fixtures and loopback dev/build servers. */

import { once } from 'node:events';
import process from 'node:process';
import { join } from 'node:path';
import { createServer as createNodeServer, type Server } from 'node:http';
import { afterAll, beforeAll } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { ViteDevServer } from 'vite';

export type ServerHandle = { base: string; close: () => Promise<void> };

export async function bootNitroServer(
  handle: (event: { req: Request }) => Promise<Response>,
): Promise<ServerHandle> {
  // Exercise the same Node HTTP adapter as oe start, including the streaming
  // request body path that a direct Request invocation would bypass.
  const { serveFetch } = await import('../src/internal/node-http.ts');
  return waitForLoopbackServer(
    serveFetch({
      hostname: '127.0.0.1',
      port: 0,
      handler: (request) => handle({ req: request }),
    }),
  );
}

export async function bootDevServer(appRoot: string): Promise<ServerHandle> {
  // The dev (hono) SSR entry imports the ADR-0044 customElements polyfill as
  // its first module (plugin.ts virtual:open-ssr-polyfill) so the dev SSR
  // runtime always has customElements defined on every route.
  const { createServer } = await import('vite');
  // The plugin scans routes relative to the process cwd, so boot from the
  // fixture directory — the dev command runs from the app root, and the tests
  // mirror that shape.
  const previousCwd = process.cwd();
  const ambientNodeEnv = process.env.NODE_ENV;
  process.chdir(appRoot);
  process.env.NODE_ENV = 'development';
  let server: ViteDevServer;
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
    if (ambientNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = ambientNodeEnv;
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
    httpServer.listen(0, '127.0.0.1');
    const handle = await waitForLoopbackServer(httpServer);
    return {
      base: handle.base,
      close: async () => {
        try {
          await handle.close();
        } finally {
          await server.close();
        }
      },
    };
  } catch (error) {
    await server.close();
    throw error;
  }
}

async function waitForLoopbackServer(server: Server): Promise<ServerHandle> {
  async function close(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') {
          reject(error);
        } else {
          resolve();
        }
      });
      // A failed streaming probe can leave a request waiting for its producer.
      server.closeAllConnections();
    });
  }

  try {
    await once(server, 'listening', { signal: AbortSignal.timeout(10_000) });
    const address = server.address();
    if (!address || typeof address === 'string' || address.address !== '127.0.0.1') {
      throw new Error('Expected a loopback HTTP server');
    }
    return { base: `http://127.0.0.1:${address.port}`, close };
  } catch (error) {
    await close();
    throw error;
  }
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

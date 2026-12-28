/**
 * Beta 3 directory and middleware contract (spec 01, D3 / D7):
 *
 * - `app/islands/` is legacy and rejected with OE-MIGRATE-002 on every route
 *   scan; `app/components/` is the single component and island directory.
 * - Nested `nested routes/<segment>/_middleware.ts` is removed: only `app/middleware.ts` and
 *   route/layout `export const middleware = [...]` are authored middleware.
 */
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { buildEntryDescriptor, renderEntry } from '../src/vite/internal/ssg/index.ts';
import { assertNoLegacyIslandsDir, scanRoutes } from '../src/vite/internal/ssg/route-scanner.ts';
import { RouteAuthoringErrorCode } from '../src/internal/error-codes.ts';

const REPO_ROOT = join(import.meta.dirname!, '..', '..', '..');

const tempRoots: string[] = [];
afterEach(async () => {
  for (const root of tempRoots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

async function createProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'oe-directory-contract-'));
  tempRoots.push(root);
  await mkdir(join(root, 'app', 'routes'), { recursive: true });
  await mkdir(join(root, 'app', 'components'), { recursive: true });
  await writeFile(
    join(root, 'app', 'routes', 'index.tsx'),
    'export default function Page() { return <main>fixture</main>; }\n',
  );
  await writeFile(
    join(root, 'app', 'components', 'card.tsx'),
    'export default function Card() { return <p>card</p>; }\n',
  );
  return root;
}

async function catchError(work: Promise<unknown>): Promise<{ code?: string; message: string }> {
  try {
    await work;
  } catch (error) {
    return {
      ...(typeof (error as { code?: unknown }).code === 'string'
        ? { code: (error as { code: string }).code }
        : {}),
      message: error instanceof Error ? error.message : String(error),
    };
  }
  throw new Error('expected the scan to fail');
}

test('the Beta 3 directory contract: app/components passes and app/islands is OE-MIGRATE-002', async () => {
  const root = await createProject();
  const routes = await scanRoutes('app/routes', '', { root });
  expect(routes.map((route) => route.filePath)).toEqual(['index.tsx']);

  await mkdir(join(root, 'app', 'islands'), { recursive: true });
  // An empty legacy directory carries no modules: nothing to migrate.
  await expect(scanRoutes('app/routes', '', { root })).resolves.toHaveLength(1);

  await writeFile(
    join(root, 'app', 'islands', 'legacy-card.tsx'),
    'export default function Legacy() { return <div />; }\n',
  );
  const error = await catchError(scanRoutes('app/routes', '', { root }));
  expect(error.code).toBe(RouteAuthoringErrorCode.ISLANDS_DIR);
  expect(error.message).toContain('legacy app/islands/ directory found');
  expect(error.message).toContain('app/components/');

  // A direct scan of an absolute project-shaped routes dir gets the same
  // default check without the caller having to pass `root`.
  const direct = await catchError(scanRoutes(join(root, 'app', 'routes')));
  expect(direct.code).toBe(RouteAuthoringErrorCode.ISLANDS_DIR);

  // The explicit migration/scan opt-out keeps the scanner usable for tooling.
  await expect(
    scanRoutes('app/routes', '', { root, skipMigrationChecks: true }),
  ).resolves.toHaveLength(1);

  const directCheck = await catchError(assertNoLegacyIslandsDir(join(root, 'app', 'islands')));
  expect(directCheck.code).toBe(RouteAuthoringErrorCode.ISLANDS_DIR);
});

test('nested nested routes/<segment>/_middleware.ts and legacy root _middleware.ts are OE-MIGRATE-001', async () => {
  for (const filePath of ['_middleware.ts', 'api/_middleware.ts', 'guide/nested/_middleware.ts']) {
    const root = await createProject();
    const target = join(root, 'app', 'routes', filePath);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, 'export default async (request, next) => next();\n');
    const error = await catchError(scanRoutes('app/routes', '', { root }));
    expect(error.code, filePath).toBe(RouteAuthoringErrorCode.MIGRATE_FILES);
    expect(error.message, filePath).toContain('routes/_middleware.ts is removed in Beta 3');
    expect(error.message, filePath).toContain('app/middleware.ts');
    expect(error.message, filePath).toContain('export const middleware');
  }
});

test('route and layout middleware are scanned as the supported middleware locations', async () => {
  const root = await createProject();
  await writeFile(
    join(root, 'app', 'routes', '_layout.tsx'),
    `export const middleware = [async (request, next) => {
  const response = await next();
  response.headers.set('x-layout', '1');
  return response;
}];
export default function Layout(props: { children: string }) { return props.children; }
`,
  );
  await writeFile(
    join(root, 'app', 'routes', 'index.tsx'),
    `export const render = 'dynamic';
export const middleware = [async (request, next) => {
  const response = await next();
  response.headers.set('x-route', '1');
  return response;
}];
export default function Page() { return <main>fixture</main>; }
`,
  );

  const routes = await scanRoutes('app/routes', '', { root });
  const layout = routes.find((route) => route.filePath === '_layout.tsx');
  const page = routes.find((route) => route.filePath === 'index.tsx');
  expect(layout).toMatchObject({ type: 'special', special: 'renderer', hasPageMiddleware: true });
  expect(page).toMatchObject({ type: 'page', hasPageMiddleware: true });

  const descriptor = buildEntryDescriptor(routes, {
    routesDir: 'app/routes',
    islandsDir: 'app/components',
    layout: false,
    globalMiddlewareModule: '/app/middleware.ts',
    middleware: { requestId: false, logger: false, cors: false, securityHeaders: false },
  });
  expect(descriptor).not.toHaveProperty('middlewareScopes');
  expect(descriptor.pageRoutes[0]).toMatchObject({ hasMiddleware: true });
  expect(descriptor.renderers[0]).toMatchObject({ hasMiddleware: true });

  const code = renderEntry(descriptor);
  expect(code).toContain('import * as __globalMiddleware from "/app/middleware.ts"');
  const globalIndex = code.indexOf('__globalMiddleware.default');
  const layoutIndex = code.indexOf('$Special_renderer_root.middleware');
  const pageIndex = code.indexOf('$Route_Index.middleware');
  expect(globalIndex, code).toBeGreaterThan(-1);
  expect(layoutIndex, code).toBeGreaterThan(globalIndex);
  expect(pageIndex, code).toBeGreaterThan(layoutIndex);
});

test('D4: a static page exporting middleware fails during route scanning with OE-ROUTE-009', async () => {
  const bodies = [
    "export const middleware = [async (_request, next) => { const response = await next(); response.headers.set('x-mw', '1'); return response; }];",
    "export const middleware = [() => new Response('Forbidden', { status: 403 })];",
  ];
  for (const middleware of bodies) {
    const root = await createProject();
    await writeFile(
      join(root, 'app', 'routes', 'index.tsx'),
      `${middleware}\nexport default function Page() { return <main>fixture</main>; }\n`,
    );
    const error = await catchError(scanRoutes('app/routes', '', { root }));
    expect(error.code).toBe(RouteAuthoringErrorCode.STATIC_MIDDLEWARE);
    expect(error.message).toContain("render = 'dynamic'");
  }
});

test('the repository fixtures, templates and examples contain no app/islands directories', () => {
  const legacyPaths = [
    'examples/order-editor/app/islands',
    'examples/quote/app/islands',
    'packages/create/templates/app/islands',
    'tests/fixtures/router-native-framework/app/islands',
    'tests/fixtures/router-request-time/app/islands',
    'tests/fixtures/router-static-only/app/base-path/islands',
    'tests/fixtures/router-ui-dogfood/app/islands',
    'tests/fixtures/third-party-web-components/app/islands',
    'tests/fixtures/web-component-interop/app/islands',
    'www/beta3/app/islands',
  ];
  for (const path of legacyPaths) {
    expect(existsSync(join(REPO_ROOT, path)), `${path} must not exist`).toBe(false);
  }
  for (const path of [
    'examples/order-editor/app/components/order-tsx.tsx',
    'examples/quote/app/components/quote-editor.tsx',
    'packages/create/templates/app/components/my-counter.tsx.tmpl',
    'tests/fixtures/router-request-time/app/components/live-counter.tsx',
    'www/beta3/components/oe-hero-island.tsx',
  ]) {
    expect(existsSync(join(REPO_ROOT, path)), `${path} must exist`).toBe(true);
  }
});

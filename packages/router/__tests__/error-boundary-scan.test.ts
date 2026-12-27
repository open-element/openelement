/**
 * `_error.tsx` route-scan, descriptor, and entry-codegen contract.
 *
 * The reserved `app/routes/.../_error.tsx` module is a special entry, never a
 * page or API route. Its default-export contract fails closed with
 * `OE-ROUTE-005`; missing `staticPaths` moved to `OE-ROUTE-007` (and duplicate
 * `staticPaths` params to `OE-ROUTE-008`) so `OE-ROUTE-005` belongs solely to
 * the error boundary.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { RouteAuthoringErrorCode } from '../src/internal/error-codes.ts';
import { errorCodes as publicErrorCodes } from '../src/error-catalog.ts';
import {
  isDirectPageFile,
  normalizePageSource,
  validateDirectPage,
  validateErrorBoundary,
} from '../src/vite/internal/page-source.ts';
import { buildEntryDescriptor } from '../src/vite/internal/ssg/entry-descriptor.ts';
import { renderEntry } from '../src/vite/internal/ssg/entry-orchestrator.ts';
import { scanRoutes } from '../src/vite/internal/ssg/route-scanner.ts';
import { expandDynamicRoutes } from '../src/vite/internal/ssg/ssg-dynamic.ts';
import type { RouteEntry } from '@openelement/protocol/framework';

const tempRoots: string[] = [];
afterEach(async () => {
  for (const root of tempRoots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function project(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'oe-error-boundary-'));
  tempRoots.push(root);
  await mkdir(join(root, 'app', 'routes'), { recursive: true });
  for (const [path, source] of Object.entries(files)) {
    const file = join(root, path);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, source, 'utf8');
  }
  return root;
}

async function scanError(root: string): Promise<{ code?: string; message: string }> {
  try {
    await scanRoutes('app/routes', '', { root });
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

const VALID_ERROR = [
  'export default function ErrorBoundary({ status, error }: { status: number; error: unknown }) {',
  '  return <main data-error-boundary>{status}:{String(error)}</main>;',
  '}',
].join('\n');

const VALID_PAGE = 'export default function Page() { return <main>home</main>; }\n';

test('OE-ROUTE-005 belongs to _error.tsx; missing staticPaths is OE-ROUTE-007', () => {
  expect(RouteAuthoringErrorCode.ERROR_BOUNDARY).toBe('OE-ROUTE-005');
  expect(RouteAuthoringErrorCode.STATIC_PATHS_REQUIRED).toBe('OE-ROUTE-007');
  expect(RouteAuthoringErrorCode.STATIC_PATHS_DUPLICATE).toBe('OE-ROUTE-008');
  for (const code of [
    RouteAuthoringErrorCode.ERROR_BOUNDARY,
    RouteAuthoringErrorCode.STATIC_PATHS_REQUIRED,
    RouteAuthoringErrorCode.STATIC_PATHS_DUPLICATE,
  ]) {
    expect(publicErrorCodes).toContain(code);
  }
  const page = 'export default function Page() { return <main /> }';
  expect(() => validateDirectPage(page, 'page.tsx', true)).toThrow('OE-ROUTE-007');
  expect(() =>
    validateDirectPage("export const render = 'dynamic'; " + page, 'page.tsx', true),
  ).not.toThrow();
});

test('duplicate staticPaths params reject with OE-ROUTE-008', async () => {
  const route = {
    path: '/posts/:id',
    tagName: 'post-page',
    module: {},
    isDynamic: true,
    paramNames: ['id'],
  };
  await expect(
    expandDynamicRoutes(
      [route],
      () => Promise.resolve({ html: '', errors: [], componentCount: 0, renderTimeMs: 0 }),
      () => Promise.resolve([{ id: 'a' }, { id: 'a' }]),
      { root: '/tmp', outDir: 'dist' },
      '/tmp',
      'dist',
    ),
  ).rejects.toMatchObject({ code: 'OE-ROUTE-008' });
});

test('_error.tsx is direct-page lowered with the { status, error } carrier', () => {
  expect(isDirectPageFile('/proj/app/routes/_error.tsx', '/proj', 'app/routes')).toBe(true);
  expect(isDirectPageFile('/proj/app/routes/blog/_error.tsx', '/proj', 'app/routes')).toBe(true);
  expect(isDirectPageFile('/proj/app/routes/_private.tsx', '/proj', 'app/routes')).toBe(false);
  expect(isDirectPageFile('/proj/app/routes/blog/_layout.tsx', '/proj', 'app/routes')).toBe(false);

  const lowered = normalizePageSource(
    [
      'import type { ErrorBoundaryProps } from "@openelement/router";',
      'export default function ErrorBoundary({ status, error }: ErrorBoundaryProps) {',
      '  return <main>{status}:{String(error)}</main>;',
      '}',
    ].join('\n'),
    '/proj/app/routes/_error.tsx',
  );
  expect(lowered).toContain('attachPageDescriptor');
  expect(lowered).toContain('props: ({ status, error }) => ({ status, error })');
  expect(lowered).toContain('__oe_direct_error_props: { status: number; error: unknown }');
  expect(lowered).toContain('const status = __oe_direct_error_props.status;');
  expect(lowered).toContain('const error = __oe_direct_error_props.error;');
  expect(lowered).not.toContain(': ErrorBoundaryProps');
});

test('_error.tsx missing or invalid default export reports OE-ROUTE-005 with fix guidance', async () => {
  const cases: Array<[string, string]> = [
    ['no default', 'export function ErrorBoundary() { return <main />; }\n'],
    ['non-function default', 'export default 42;\n'],
    ['non-JSX default', 'export default function ErrorBoundary() { return "plain"; }\n'],
    [
      'wrong destructured prop',
      'export default function ErrorBoundary({ data }: { data: unknown }) { return <main />; }\n',
    ],
  ];
  for (const [name, source] of cases) {
    const root = await project({
      'app/routes/index.tsx': VALID_PAGE,
      'app/routes/_error.tsx': source,
    });
    const error = await scanError(root);
    expect(error.code, name).toBe('OE-ROUTE-005');
    expect(error.message, name).toContain('export default function Error({ status, error })');
  }

  expect(() =>
    validateErrorBoundary('export default function E() { return <main />; }', '_error.tsx'),
  ).not.toThrow();
  expect(() =>
    validateErrorBoundary('export function E() { return <main />; }', '_error.tsx'),
  ).toThrow('OE-ROUTE-005');
  expect(() =>
    validateErrorBoundary(
      'export default function E({ status }: { status: number }) { return <main />; }',
      '_error.tsx',
    ),
  ).not.toThrow();
  expect(() =>
    validateErrorBoundary(
      'export default function E({ status, error }: { status: number; error: unknown }, extra: unknown) { return <main />; }',
      '_error.tsx',
    ),
  ).toThrow('OE-ROUTE-005');
  expect(() =>
    validateErrorBoundary(
      'export default function E([status]: [number]) { return <main />; }',
      '_error.tsx',
    ),
  ).toThrow('OE-ROUTE-005');
});

test('_error.ts must be a TSX module (OE-ROUTE-005)', async () => {
  const root = await project({
    'app/routes/index.tsx': VALID_PAGE,
    'app/routes/_error.ts': 'export default function E() { return null; }\n',
  });
  const error = await scanError(root);
  expect(error.code).toBe('OE-ROUTE-005');
  expect(error.message).toContain('_error must be a TSX module');
});

test('_error.tsx scans as a special entry and descriptor scopes it deepest-first', async () => {
  const root = await project({
    'app/routes/index.tsx': VALID_PAGE,
    'app/routes/_layout.tsx':
      'export default function Layout({ children }: { children: string }) { return <div data-layout>{children}</div>; }\n',
    'app/routes/_error.tsx': VALID_ERROR,
    'app/routes/blog/_layout.tsx':
      'export default function BlogLayout({ children }: { children: string }) { return <section data-blog-layout>{children}</section>; }\n',
    'app/routes/blog/_error.tsx': VALID_ERROR,
    'app/routes/blog/index.tsx': VALID_PAGE,
    'app/routes/blog/_private.tsx': VALID_PAGE,
  });
  const routes = await scanRoutes('app/routes', '', { root });
  const errorEntries = routes.filter((route) => route.special === 'error');
  expect(errorEntries.map((route) => route.filePath)).toEqual(['_error.tsx', 'blog/_error.tsx']);
  expect(errorEntries.every((route) => route.type === 'special')).toBe(true);
  expect(errorEntries.map((route) => route.varName)).toEqual([
    'Special_error_root',
    'Special_error_blog',
  ]);
  // The root `_error.tsx` does not become a route or a renderer.
  expect(routes.some((route) => route.type === 'page' && route.filePath === '_error.tsx')).toBe(
    false,
  );
  expect(
    routes.filter((route) => route.special === 'renderer').map((route) => route.filePath),
  ).toEqual(['_layout.tsx', 'blog/_layout.tsx']);
  // The private `_` module stays ignored.
  expect(routes.some((route) => route.filePath === 'blog/_private.tsx')).toBe(false);

  const descriptor = buildEntryDescriptor(routes, {
    routesDir: 'app/routes',
    layout: false,
  });
  expect(descriptor.errorBoundaries).toEqual([
    {
      varName: '$Special_error_blog',
      scope: '/blog',
      importPath: '/app/routes/blog/_error.tsx',
      depth: 1,
    },
    {
      varName: '$Special_error_root',
      scope: '/',
      importPath: '/app/routes/_error.tsx',
      depth: 0,
    },
  ]);
  // Error boundaries never leak into renderers or page routes.
  expect(descriptor.renderers.map((renderer) => renderer.varName)).toEqual([
    '$Special_renderer_blog',
    '$Special_renderer_root',
  ]);
  expect(descriptor.pageRoutes.map((route) => route.path)).toEqual(['/', '/blog']);

  const code = renderEntry(descriptor);
  expect(code).toContain('import * as $Special_error_blog from "/app/routes/blog/_error.tsx"');
  expect(code).toContain('import * as $Special_error_root from "/app/routes/_error.tsx"');
  expect(code).toContain('renderFunctionPageAwaited as __renderFunctionPageAwaited');
  expect(code).toContain('{ scope: "/blog", module: $Special_error_blog }');
  expect(code).toContain('{ scope: "/", module: $Special_error_root }');
  // Request handlers carry the boundary channel with the compiled function-page
  // render and the status/error props; the old projector seam is gone.
  expect(code).toContain(
    'const __errorBoundary = __resolveErrorBoundary("/", __failedLayoutScope);',
  );
  expect(code).toContain(
    '__renderFunctionPageAwaited(__boundaryPage, { status: 500, error: err })',
  );
  expect(code).not.toContain('__pageErrorProps');
  expect(code).not.toContain('__page.error');
});

test('a project without _error.tsx keeps the error-boundary-free entry bytes', () => {
  const routes: RouteEntry[] = [
    { path: '/', filePath: 'index.tsx', type: 'page', varName: 'pageIndex' },
  ];
  const descriptor = buildEntryDescriptor(routes, { routesDir: 'app/routes' });
  expect(descriptor).not.toHaveProperty('errorBoundaries');
  const code = renderEntry(descriptor);
  for (const token of [
    '__errorBoundaries',
    '__resolveErrorBoundary',
    '__errorLayoutAllowed',
    '__matchingRendererScopes',
    'Special_error_',
  ]) {
    expect(code.includes(token), token).toBe(false);
  }
});

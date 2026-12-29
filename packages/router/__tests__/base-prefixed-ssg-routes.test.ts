/**
 * R2: base-prefixed route paths must not be dropped by SSG.
 *
 * With `base: '/sub/'` and routes `/sub` or `/sub/foo`, ownership used to pass
 * the base-less route path to `matchRouteId`, which stripped `/sub` a second
 * time and compared the wrong winner. Ownership now resolves against the
 * public URL built with the deployment base, for static, dynamic and i18n
 * documents.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build, createLogger } from 'vite';
import { afterAll, expect, test } from 'vitest';
import { openElement } from '../src/vite/index.ts';
import { createHttpRouteMiddleware } from '../src/internal/router/http-middleware.ts';
import { ownsPageUrl } from '../src/vite/internal/ssg/page-url-forms.ts';
import type { RouteInfoEntry } from '@openelement/protocol/ssg';

const tempRoots: string[] = [];
afterAll(async () => {
  for (const root of tempRoots.splice(0)) await rm(root, { recursive: true, force: true });
});

function route(filePath: string, path: string, isDynamic = false): RouteInfoEntry {
  return { filePath, path, tagName: 'div', isDynamic, paramNames: isDynamic ? ['id'] : [] };
}

function matchIds(records: Array<{ id: string; path: string }>) {
  return createHttpRouteMiddleware(
    records.map(({ id, path }) => ({
      id,
      path,
      handlers: { GET: () => new Response('matched') },
    })),
    { deploymentBase: '/sub/' },
  ).matchRouteId;
}

test('R2 unit: page ownership resolves the public URL under the deployment base', () => {
  const match = matchIds([
    { id: 'index.tsx', path: '/' },
    { id: 'sub.tsx', path: '/sub' },
    { id: 'sub/foo.tsx', path: '/sub/foo' },
    { id: 'sub/[id].tsx', path: '/sub/:id' },
    { id: 'sub/foo.tsx::locale:zh', path: '/zh/sub/foo' },
    { id: 'sub/[id].tsx::locale:zh', path: '/zh/sub/:id' },
  ]);

  // Route paths that begin with the deployment-base segment.
  expect(ownsPageUrl(match, route('sub.tsx', '/sub'), '/sub', { base: '/sub/' })).toBe(true);
  expect(ownsPageUrl(match, route('sub/foo.tsx', '/sub/foo'), '/sub/foo', { base: '/sub/' })).toBe(
    true,
  );
  expect(
    ownsPageUrl(match, route('sub/[id].tsx', '/sub/[id]', true), '/sub/x', { base: '/sub/' }),
  ).toBe(true);
  expect(
    ownsPageUrl(match, route('sub/foo.tsx', '/sub/foo'), '/zh/sub/foo', {
      base: '/sub/',
      locale: 'zh',
    }),
  ).toBe(true);
  expect(
    ownsPageUrl(match, route('sub/[id].tsx', '/sub/[id]', true), '/zh/sub/x', {
      base: '/sub/',
      locale: 'zh',
    }),
  ).toBe(true);
  // Base-less lookup reproduces the old double-strip failure the base fixes.
  expect(ownsPageUrl(match, route('sub/foo.tsx', '/sub/foo'), '/sub/foo')).toBe(false);
  expect(ownsPageUrl(match, route('sub/[id].tsx', '/sub/[id]', true), '/sub/x')).toBe(false);
  // Ordinary routes keep their ownership.
  expect(ownsPageUrl(match, route('index.tsx', '/'), '/', { base: '/sub/' })).toBe(true);
});

function configFor(root: string, extra: Record<string, unknown> = {}) {
  return {
    configFile: false as const,
    root,
    logLevel: 'silent' as const,
    customLogger: createLogger('error'),
    plugins: [
      openElement({
        layout: false,
        tailwind: false,
        i18n: { locales: ['en', 'zh'], defaultLocale: 'en' },
      }),
    ],
    ...extra,
  };
}

async function project(files: Record<string, string>): Promise<string> {
  const parent = join(import.meta.dirname, '../../../www/.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'base-prefixed-ssg-'));
  tempRoots.push(root);
  await writeFile(join(root, 'package.json'), '{"type":"module","private":true}');
  for (const [path, source] of Object.entries(files)) {
    const file = join(root, path);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, source, 'utf8');
  }
  return root;
}

async function withProductionEnv<T>(run: () => Promise<T>): Promise<T> {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
}

test('R2 build: base-prefixed route paths emit static, dynamic and i18n documents', async () => {
  const root = await project({
    'app/routes/index.tsx':
      'export default function Home() { return <main data-home>home</main>; }\n',
    'app/routes/sub.tsx':
      'export default function SubPage() { return <main data-sub-page>sub page</main>; }\n',
    'app/routes/sub/foo.tsx':
      'export default function SubFoo() { return <main data-sub-foo>sub foo</main>; }\n',
    'app/routes/sub/[id].tsx': `export function staticPaths() { return [{ id: 'x' }]; }
export default function SubItem({ params }: { params: Record<string, string> }) {
  return <main data-sub-dynamic={params.id}>sub dynamic</main>;
}
`,
  });
  await withProductionEnv(() => build(configFor(root, { base: '/sub/' }) as never));

  // Static route paths under the base's own first segment.
  expect(await readFile(join(root, 'dist-public/index.html'), 'utf8')).toContain('data-home');
  expect(await readFile(join(root, 'dist-public/sub/index.html'), 'utf8')).toContain(
    'data-sub-page',
  );
  expect(await readFile(join(root, 'dist-public/sub/foo/index.html'), 'utf8')).toContain(
    'data-sub-foo',
  );
  // Dynamic route instance under the base.
  expect(await readFile(join(root, 'dist-public/sub/x/index.html'), 'utf8')).toContain(
    'data-sub-dynamic="x"',
  );
  // Locale copies of all three, still emitted base-less.
  expect(await readFile(join(root, 'dist-public/zh/index.html'), 'utf8')).toContain('data-home');
  expect(await readFile(join(root, 'dist-public/zh/sub/index.html'), 'utf8')).toContain(
    'data-sub-page',
  );
  expect(await readFile(join(root, 'dist-public/zh/sub/foo/index.html'), 'utf8')).toContain(
    'data-sub-foo',
  );
  expect(await readFile(join(root, 'dist-public/zh/sub/x/index.html'), 'utf8')).toContain(
    'data-sub-dynamic="x"',
  );
  // The output tree stays base-less.
  await expect(
    readFile(join(root, 'dist-public/sub/sub/foo/index.html'), 'utf8'),
  ).rejects.toThrow();
}, 120_000);

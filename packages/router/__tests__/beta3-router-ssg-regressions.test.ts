/**
 * Build regressions for the router-core review findings:
 * - R-11: SSG dynamic/i18n loader context request/url/searchParams carry the
 *   actual public path (locale + deployment base), not the route pattern.
 * - R-12: BuildLedger resolves base-prefixed client assets against outDir
 *   (build `base: '/sub/'`).
 * - R-14: a non-function `staticPaths` export fails with OE-ROUTE-007 instead
 *   of silently emitting zero pages; a type-only export fails the compile
 *   guard.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build, createLogger } from 'vite';
import { afterAll, expect, test } from 'vitest';
import { openElement } from '../src/vite/index.ts';
import { scanRoutes } from '../src/vite/internal/ssg/route-scanner.ts';
import type { BuildLedger } from '../src/vite/adapter.ts';

const tempRoots: string[] = [];
afterAll(async () => {
  for (const root of tempRoots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function project(files: Record<string, string>): Promise<string> {
  const parent = join(import.meta.dirname, '../../../www/.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'review-fix-ssg-'));
  tempRoots.push(root);
  await writeFile(join(root, 'package.json'), '{"type":"module","private":true}');
  for (const [path, source] of Object.entries(files)) {
    const file = join(root, path);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, source, 'utf8');
  }
  return root;
}

function configFor(root: string, extra: Record<string, unknown> = {}) {
  return {
    configFile: false as const,
    root,
    logLevel: 'silent' as const,
    customLogger: createLogger('error'),
    plugins: [openElement({ layout: false, tailwind: false })],
    ...extra,
  };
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

test('R-11/R-12: SSG dynamic + i18n loader URLs use the public path (base and locale); BuildLedger measures base-prefixed assets', async () => {
  const root = await project({
    'app/routes/index.tsx':
      'export default function Home() { return <main data-home>home</main>; }\n',
    'app/routes/posts/[id].tsx': `import { Form, type PageProps } from '@openelement/router';\nexport async function staticPaths() { return [{ id: 'hello' }]; }\nexport async function loader(context: { request: Request; url: URL; searchParams: URLSearchParams; params: Record<string, string> }) {\n  return {\n    pathname: context.url.pathname,\n    requestUrl: context.request.url,\n    query: context.searchParams.get('q') ?? 'none',\n    id: context.params.id,\n  };\n}\nexport default function Post({ data }: PageProps<typeof loader>) {\n  return (\n    <main data-post>\n      {data.pathname + '|' + data.requestUrl + '|' + data.query + '|' + data.id}\n      <Form method="post" action="/save"><button>Save</button></Form>\n    </main>\n  );\n}\n`,
  });
  let ledger: BuildLedger | undefined;
  await withProductionEnv(() =>
    build(
      configFor(root, {
        base: '/sub/',
        plugins: [
          openElement({
            layout: false,
            tailwind: false,
            i18n: { locales: ['en', 'zh'], defaultLocale: 'en' },
            adapters: [
              {
                name: 'ledger-capture',
                onBuildComplete(value: BuildLedger) {
                  ledger = value;
                },
              },
            ],
          }),
        ],
      }) as never,
    ),
  );

  const enHtml = await readFile(join(root, 'dist-public/posts/hello/index.html'), 'utf8');
  expect(enHtml).toContain('/sub/posts/hello|http://localhost/sub/posts/hello|none|hello');
  const zhHtml = await readFile(join(root, 'dist-public/zh/posts/hello/index.html'), 'utf8');
  expect(zhHtml).toContain('/sub/zh/posts/hello|http://localhost/sub/zh/posts/hello|none|hello');
  // The deployment base prefixes emitted client asset URLs; the files
  // themselves stay under outDir/client.
  expect(enHtml).toMatch(/src="\/sub\/client\/islands\/client-[^"]+\.js"/);
  expect(enHtml).toMatch(/href="\/sub\/client\//);

  expect(ledger).toBeDefined();
  for (const pagePath of ['/posts/hello', '/zh/posts/hello']) {
    const page = ledger!.pages.find((entry) => entry.path === pagePath);
    expect(page, `ledger page ${pagePath}`).toBeDefined();
    expect(page!.javascriptBytes, `${pagePath} javascriptBytes`).toBeGreaterThan(0);
    expect(page!.reachableJavascriptBytes, `${pagePath} reachable`).toBeGreaterThanOrEqual(
      page!.javascriptBytes,
    );
    expect(page!.unresolvedScripts, `${pagePath} unresolved`).toEqual([]);
  }
}, 120_000);

test('R-11 static: prerendered static loaders and middleware see the deployment base; routes and artifacts stay base-relative', async () => {
  const root = await project({
    'app/middleware.ts': `export default [
  async (request: Request, next: () => Promise<Response>) => {
    const response = await next();
    const type = response.headers.get('content-type') ?? '';
    if (!type.includes('text/html')) return response;
    const html = await response.text();
    const marker = '<div data-global-mw-path="' + new URL(request.url).pathname + '"></div>';
    return new Response(html.replace('</body>', marker + '</body>'), {
      status: response.status,
      headers: response.headers,
    });
  },
];
`,
    'app/middleware/observe.ts': `export default async function observe(request: Request, next: () => Promise<Response>) {
  const response = await next();
  const type = response.headers.get('content-type') ?? '';
  if (!type.includes('text/html')) return response;
  const html = await response.text();
  const marker = '<div data-fetch-mw-path="' + new URL(request.url).pathname + '"></div>';
  return new Response(html.replace('</body>', marker + '</body>'), {
    status: response.status,
    headers: response.headers,
  });
}
`,
    'app/routes/index.tsx': `export async function loader(context: { request: Request; url: URL; searchParams: URLSearchParams }) {
  return {
    pathname: context.url.pathname,
    requestUrl: context.request.url,
    query: context.searchParams.toString(),
  };
}
export default function Home({ data }: { data: { pathname: string; requestUrl: string; query: string } }) {
  return <main data-static-home>{data.pathname + '|' + data.requestUrl + '|' + data.query}</main>;
}
`,
    'app/routes/about.tsx': `export async function loader(context: { request: Request; url: URL; searchParams: URLSearchParams }) {
  return {
    pathname: context.url.pathname,
    requestUrl: context.request.url,
    query: context.searchParams.toString(),
  };
}
export default function About({ data }: { data: { pathname: string; requestUrl: string; query: string } }) {
  return <main data-static-about>{data.pathname + '|' + data.requestUrl + '|' + data.query}</main>;
}
`,
    'app/routes/posts/[id].tsx': `export async function staticPaths() { return [{ id: 'hello' }]; }
export async function loader(context: { request: Request; url: URL; searchParams: URLSearchParams; params: Record<string, string> }) {
  return {
    pathname: context.url.pathname,
    requestUrl: context.request.url,
    query: context.searchParams.get('q') ?? 'none',
    id: context.params.id,
  };
}
export default function Post({ data }: { data: { pathname: string; requestUrl: string; query: string; id: string } }) {
  return <main data-post>{data.pathname + '|' + data.requestUrl + '|' + data.query + '|' + data.id}</main>;
}
`,
  });
  await withProductionEnv(() =>
    build(
      configFor(root, {
        base: '/sub/',
        plugins: [
          openElement({
            layout: false,
            tailwind: false,
            i18n: { locales: ['en', 'zh'], defaultLocale: 'en' },
            middleware: { use: ['./app/middleware/observe.ts'] },
          }),
        ],
      }) as never,
    ),
  );

  // Static pages go through app.fetch: route matching is route-relative, but
  // loader and both middleware layers observe the deployed public URL.
  const home = await readFile(join(root, 'dist-public/index.html'), 'utf8');
  expect(home).toContain('/sub/|http://localhost/sub/|');
  expect(home).toContain('data-global-mw-path="/sub/"');
  expect(home).toContain('data-fetch-mw-path="/sub/"');
  const about = await readFile(join(root, 'dist-public/about/index.html'), 'utf8');
  expect(about).toContain('/sub/about|http://localhost/sub/about|');
  expect(about).toContain('data-global-mw-path="/sub/about"');
  expect(about).toContain('data-fetch-mw-path="/sub/about"');
  // The deployment base prefixes the public URL, never the output path.
  await expect(readFile(join(root, 'dist-public/sub/about/index.html'), 'utf8')).rejects.toThrow();

  // The dynamic and i18n owners keep the same public URL contract under base.
  const post = await readFile(join(root, 'dist-public/posts/hello/index.html'), 'utf8');
  expect(post).toContain('/sub/posts/hello|http://localhost/sub/posts/hello|none|hello');
  const zhPost = await readFile(join(root, 'dist-public/zh/posts/hello/index.html'), 'utf8');
  expect(zhPost).toContain('/sub/zh/posts/hello|http://localhost/sub/zh/posts/hello|none|hello');
  // The static page's locale copy renders through the SSG renderRoute owner.
  const zhHome = await readFile(join(root, 'dist-public/zh/index.html'), 'utf8');
  expect(zhHome).toContain('/sub/zh|http://localhost/sub/zh|');
}, 120_000);

test('R-14 runtime: a re-exported non-function staticPaths fails the build with OE-ROUTE-007', async () => {
  const root = await project({
    'app/routes/posts/[id].tsx':
      "export { staticPaths } from './_paths';\nexport default function Post() { return <main data-post>post</main>; }\n",
    'app/routes/posts/_paths.ts': "export const staticPaths = [{ id: 'hello' }];\n",
  });
  let caught: unknown;
  try {
    await withProductionEnv(() => build(configFor(root) as never));
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeDefined();
  // The SSG build wraps pipeline throws in SsrRenderError; the OE-ROUTE-007
  // failure stays on the cause chain (and is what the build log reports).
  const messages: string[] = [];
  let current: unknown = caught;
  for (let depth = 0; current !== undefined && current !== null && depth < 8; depth += 1) {
    const record = current as { message?: unknown; cause?: unknown; sourceError?: unknown };
    messages.push(String(record.message ?? current));
    current = record.cause ?? record.sourceError;
  }
  const combined = messages.join('\n');
  expect(combined).toContain('OE-ROUTE-007');
  expect(combined).toContain('staticPaths');
  let wrotePage = true;
  try {
    await readFile(join(root, 'dist-public/posts/hello/index.html'), 'utf8');
  } catch {
    wrotePage = false;
  }
  expect(wrotePage).toBe(false);
}, 120_000);

test('F-2: re-exported render fails the build with OE-ROUTE-010 and a located diagnostic', async () => {
  const root = await project({
    'app/routes/_mode.ts': "export const render = 'dynamic';\n",
    'app/routes/render.tsx':
      "export { render } from './_mode';\nexport default function RenderPage() { return <main data-render>rendered</main>; }\n",
  });
  let caught: unknown;
  try {
    await withProductionEnv(() => build(configFor(root) as never));
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeDefined();
  const messages: string[] = [];
  let current: unknown = caught;
  for (let depth = 0; current !== undefined && current !== null && depth < 8; depth += 1) {
    const record = current as { message?: unknown; cause?: unknown; sourceError?: unknown };
    messages.push(String(record.message ?? current));
    current = record.cause ?? record.sourceError;
  }
  const combined = messages.join('\n');
  expect(combined).toContain('OE-ROUTE-010');
  expect(combined).toContain('app/routes/render.tsx:1:10');
  expect(combined).toContain("export const render = 'dynamic'");
  let wrotePage = true;
  try {
    await readFile(join(root, 'dist-public/render/index.html'), 'utf8');
  } catch {
    wrotePage = false;
  }
  expect(wrotePage).toBe(false);
}, 120_000);

test('R-14 compile: non-function and type-only staticPaths exports fail route scanning with OE-ROUTE-007', async () => {
  for (const source of [
    "export const staticPaths = [{ id: 'hello' }];\n",
    "export type { staticPaths } from './types';\n",
  ]) {
    const root = await project({
      'app/routes/posts/[id].tsx': `${source}export default function Post() { return <main>post</main>; }\n`,
    });
    let code: unknown;
    let message = '';
    try {
      await scanRoutes('app/routes', '', { root });
    } catch (error) {
      code = (error as { code?: unknown }).code;
      message = String((error as Error)?.message ?? error);
    }
    expect(code, source).toBe('OE-ROUTE-007');
    expect(message, source).toContain('OE-ROUTE-007');
    if (source.includes('export type')) expect(message).toContain('export type');
  }
});

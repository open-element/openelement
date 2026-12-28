import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build, createLogger, createServer } from 'vite';
import { expect, test } from 'vitest';
import { openElement } from '../src/vite/index.ts';
import {
  normalizeLayoutSource,
  normalizePageSource,
  validateDirectPage,
} from '../src/vite/internal/page-source.ts';

test('direct page contracts reject ambiguous actions and missing static paths', () => {
  const page = 'export default function Page() { return <main /> }';
  expect(() => validateDirectPage(page, 'page.tsx', true)).toThrow('OE-ROUTE-007');
  expect(() =>
    validateDirectPage("export const render = 'dynamic'; " + page, 'page.tsx', true),
  ).not.toThrow();
  expect(() =>
    validateDirectPage(
      'export const action = () => 1; export const actions = {}; ' + page,
      'page.tsx',
      false,
    ),
  ).toThrow('OE-ROUTE-002');
  expect(() =>
    validateDirectPage(
      "import { Form } from '@openelement/router'; " +
        'export const actions = { save: () => 1 }; export default function Page() { return <Form action="?/remove" /> }',
      'page.tsx',
      false,
    ),
  ).toThrow('OE-ROUTE-004');
});

test('D4: static pages reject explicit route middleware at compile time', () => {
  const page = 'export default function Page() { return <main />; }';
  const headerMiddleware =
    "export const middleware = [async (_request: Request, next: () => Promise<Response>) => { const response = await next(); response.headers.set('x-mw', '1'); return response; }]; ";
  const shortCircuitMiddleware =
    "export const middleware = [() => new Response('Forbidden', { status: 403 })]; ";
  for (const middleware of [headerMiddleware, shortCircuitMiddleware]) {
    // Both explicit `render = 'static'` and the default static mode reject
    // route middleware: static output never runs the request-time chain.
    for (const prefix of ['', "export const render = 'static'; "]) {
      expect(() => validateDirectPage(prefix + middleware + page, 'page.tsx', false)).toThrow(
        'OE-ROUTE-009',
      );
      expect(() => validateDirectPage(prefix + middleware + page, 'page.tsx', false)).toThrow(
        "render = 'dynamic'",
      );
    }
    expect(() =>
      validateDirectPage(
        "export const render = 'dynamic'; " + middleware + page,
        'page.tsx',
        false,
      ),
    ).not.toThrow();
  }
  expect(() =>
    validateDirectPage("export const render = 'static'; " + page, 'page.tsx', false),
  ).not.toThrow();
});

test('direct page normalization lowers functions and leaves ordinary helpers alone', () => {
  expect(
    normalizePageSource('export default function Page() { return <main />; }', 'index.tsx'),
  ).toContain('attachPageDescriptor');
  expect(normalizePageSource('export default function handler() {}', 'api.ts')).toBeUndefined();
  expect(() => validateDirectPage('export default definePage(Page)', 'page.tsx', false)).toThrow(
    'definePage() was retired in Beta 3',
  );
});

test('staticPaths must be callable: non-function literals and type-only exports fail OE-ROUTE-007', () => {
  const page = 'export default function Page() { return <main />; }';
  for (const [source, kind] of [
    ["export const staticPaths = [{ id: 'a' }]; ", 'array'],
    ["export const staticPaths = { id: 'a' }; ", 'object'],
    ['export const staticPaths = null; ', 'null'],
    ["export const staticPaths = 'all'; ", 'string'],
    ['export class staticPaths {} ', 'class'],
  ] as const) {
    for (const prefix of ['', "export const render = 'static'; "]) {
      expect(() => validateDirectPage(prefix + source + page, 'posts/[id].tsx', true)).toThrow(
        'OE-ROUTE-007',
      );
      expect(() => validateDirectPage(prefix + source + page, 'posts/[id].tsx', true)).toThrow(
        `got ${kind}`,
      );
    }
    // A request-time dynamic route never calls staticPaths: the unused
    // export must not block it.
    expect(() =>
      validateDirectPage(
        "export const render = 'dynamic'; " + source + page,
        'posts/[id].tsx',
        true,
      ),
    ).not.toThrow();
  }
  // Valid callable forms: function declaration, arrow/function expression, and
  // re-exports whose function type only the runtime can inspect.
  for (const source of [
    "export async function staticPaths() { return [{ id: 'a' }]; } ",
    "export const staticPaths = async () => [{ id: 'a' }]; ",
    "export const staticPaths = function () { return [{ id: 'a' }]; }; ",
    "export { staticPaths } from './paths'; ",
  ]) {
    expect(() => validateDirectPage(source + page, 'posts/[id].tsx', true)).not.toThrow();
  }
  // A type-only export is not a runtime staticPaths function; the diagnostic
  // names the type-only cause instead of silently skipping pages.
  expect(() =>
    validateDirectPage(
      "export type { staticPaths } from './types'; " + page,
      'posts/[id].tsx',
      true,
    ),
  ).toThrow(/export type/);
});

test('export-list head/render (local and re-exported) lower into the page descriptor', () => {
  const local = normalizePageSource(
    "const head = { title: 'Local list' };\nconst render = 'dynamic';\nexport { head, render };\nexport default function Page() { return <main />; }",
    'index.tsx',
  )!;
  expect(local).toContain('head: head');
  expect(local).toContain('renderIntent: { mode: render }');

  const aliased = normalizePageSource(
    "const title = 'Aliased';\nexport { title as head };\nexport default function Page() { return <main />; }",
    'index.tsx',
  )!;
  expect(aliased).toContain('head: title');

  const reexportedHead = normalizePageSource(
    "export { head } from './_head';\nexport default function Page() { return <main />; }",
    'index.tsx',
  )!;
  expect(reexportedHead).toContain('import { head as __oe_direct_reexport_head } from "./_head"');
  expect(reexportedHead).toContain('head: __oe_direct_reexport_head');

  const reexportedRender = normalizePageSource(
    "export { render } from './_mode';\nexport default function Page() { return <main />; }",
    'index.tsx',
  )!;
  expect(reexportedRender).toContain(
    'import { render as __oe_direct_reexport_render } from "./_mode"',
  );
  expect(reexportedRender).toContain('renderIntent: { mode: __oe_direct_reexport_render }');

  // Type-only exports never become runtime descriptor fields.
  const typeOnly = normalizePageSource(
    "export type { head } from './types';\nexport default function Page() { return <main />; }",
    'index.tsx',
  )!;
  expect(typeOnly).not.toContain('__oe_direct_reexport_head');
  expect(typeOnly).not.toContain('head:');
});

test('layout children replacement disables $-pattern expansion', () => {
  const { source } = normalizeLayoutSource(
    'export default function Layout({ children }: { children: string }) { return <div>{children}</div>; }',
    '/proj/app/routes/_layout.tsx',
  );
  expect(source).toContain("replaceAll('__OE_LAYOUT_CHILDREN__', () => content)");
});

test('direct page exports render in dev and static builds', async () => {
  const parent = join(import.meta.dirname, '../../../www/.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'beta3-page-'));
  let server: Awaited<ReturnType<typeof createServer>> | undefined;
  const originalConsoleError = console.error;
  try {
    await mkdir(join(root, 'app/routes'), { recursive: true });
    await writeFile(join(root, 'package.json'), '{"type":"module","private":true}');
    await writeFile(
      join(root, 'app/routes/index.tsx'),
      `
      import { Form, type PageProps } from '@openelement/router';
      export const head = { title: 'Direct page' };
      export const render = 'static';
      export const loader = async () => ({ greeting: 'Hello direct page' });
      export default function Home({ data }: PageProps<typeof loader>) {
        const greeting = data.greeting;
        return <main><h1>{greeting}</h1><Form method="post" enhance={false}><button>Save</button></Form></main>;
      }
    `,
    );
    const logs: string[] = [];
    console.error = (...args: unknown[]) => {
      logs.push(args.map((arg) => String((arg as Error)?.stack ?? arg)).join(' '));
      originalConsoleError(...args);
    };
    const logger = createLogger('error');
    const originalError = logger.error.bind(logger);
    logger.error = (msg, options) => {
      logs.push(String(msg));
      originalError(msg, options);
    };
    const config = () => ({
      configFile: false as const,
      root,
      logLevel: 'error' as const,
      customLogger: logger,
      plugins: [openElement({ layout: false, tailwind: false })],
    });
    server = await createServer({ ...config(), server: { port: 0, host: '127.0.0.1' } });
    await server.listen();
    const address = server.httpServer!.address();
    if (!address || typeof address === 'string') throw Error('Missing address');
    const response = await fetch('http://127.0.0.1:' + address.port + '/');
    const html = await response.text();
    expect(response.status, html.slice(0, 800) + '\nLOGS:\n' + logs.join('\n').slice(0, 2000)).toBe(
      200,
    );
    expect(html).toContain('Hello direct page');
    expect(html).toContain('<title>Direct page</title>');
    expect(html).toContain('<form method=');
    await server.close();
    server = undefined;
    await build(config());
    expect(await readFile(join(root, 'dist-public/index.html'), 'utf8')).toContain(
      'Hello direct page',
    );
  } finally {
    console.error = originalConsoleError;
    await server?.close();
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

test('nested children layouts wrap pages in dev and static builds', async () => {
  const parent = join(import.meta.dirname, '../../../www/.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'beta3-layout-'));
  let server: Awaited<ReturnType<typeof createServer>> | undefined;
  try {
    await mkdir(join(root, 'app/routes/docs'), { recursive: true });
    await writeFile(join(root, 'package.json'), '{"type":"module","private":true}');
    await writeFile(
      join(root, 'app/routes/docs/_layout.tsx'),
      'export default function Layout({ children }: { children: unknown }) { return <section class="wrapper">{children}</section>; }',
    );
    await writeFile(
      join(root, 'app/routes/docs/index.tsx'),
      'export default function Page() { return <p>Nested page</p>; }',
    );
    const config = () => ({
      configFile: false as const,
      root,
      logLevel: 'silent' as const,
      plugins: [openElement({ layout: false, tailwind: false })],
    });
    server = await createServer({ ...config(), server: { port: 0, host: '127.0.0.1' } });
    await server.listen();
    const address = server.httpServer!.address();
    if (!address || typeof address === 'string') throw Error('Missing address');
    const response = await fetch('http://127.0.0.1:' + address.port + '/docs');
    const html = await response.text();
    expect(response.status, html.slice(0, 800)).toBe(200);
    expect(html).toContain('<section class="wrapper"><p>Nested page</p></section>');
    await server.close();
    server = undefined;
    await build(config());
    expect(await readFile(join(root, 'dist-public/docs/index.html'), 'utf8')).toContain(
      'Nested page',
    );
  } finally {
    await server?.close();
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

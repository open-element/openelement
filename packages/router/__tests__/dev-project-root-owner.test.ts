/**
 * RK-02/R2 — consumer form: a real dev server whose project ROOT is not the
 * process cwd, with NO `process.chdir` masking.
 *
 * The confirmed runtime defect was the "project root dual owner": the scanner,
 * watcher and CEM channel each read `process.cwd()` while Vite's resolved
 * config root (`state.viteRoot`) is the actual project. A host that boots a
 * child dev server (or any tool that keeps its own cwd) got 0 routes at startup
 * and no reload after a route edit.
 *
 * This test is deliberately a different tree from `process.cwd()` for its whole
 * lifetime. The rows are the committed guards for that contract:
 *
 * 1. the app's startup page renders (the startup scan found the routes under
 *    the Vite root);
 * 2. a route file ADDED while the server runs is served after the watcher's
 *    rescan, and the rescan signals a full reload of the dev channel;
 * 3. a route file CHANGED while the server runs does the same;
 * 4. a NESTED `.mdx` route renders 200 — its tag derives from the route-relative
 *    path, so anchoring `app/routes` at the cwd instead of the Vite root (the
 *    residual RK-02-MDX defect) lowered it under its basename tag while the
 *    entry registered the path-derived one, a request-time 500.
 *
 * Every row keeps the Vite root and the process cwd different on purpose: no
 * `process.chdir` masks a cwd-anchored read.
 */
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { join } from 'node:path';
import { openElement } from '../src/vite/app-vite.ts';

const FIXTURE_DIR = join(import.meta.dirname!, '../__test_fixtures__/dev-project-root-owner');

const INDEX_PAGE = `import { definePage } from '@openelement/router';
export function HomePage() {
  return <main id='project-root-probe'>the project-root page rendered</main>;
}
export default definePage(HomePage);
`;

const ADDED_PAGE = `import { definePage } from '@openelement/router';
export function AddedPage() {
  return <main id='added-route-probe'>the added project route rendered</main>;
}
export default definePage(AddedPage);
`;

/** A route at a nested path: only the route-RELATIVE tag derivation can name it. */
const NESTED_MDX_PATH = 'app/routes/docs/getting-started.mdx';
const NESTED_MDX = `# Nested MDX page

The nested .mdx route rendered from the project root.
`;

function writeFixture(): void {
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
  mkdirSync(join(FIXTURE_DIR, 'app/routes/docs'), { recursive: true });
  mkdirSync(join(FIXTURE_DIR, 'app/islands'), { recursive: true });
  mkdirSync(join(FIXTURE_DIR, 'node_modules/@openelement'), { recursive: true });
  writeFileSync(join(FIXTURE_DIR, 'index.html'), '<html><body></body></html>', 'utf8');
  writeFileSync(
    join(FIXTURE_DIR, 'package.json'),
    JSON.stringify({ name: 'dev-project-root-owner-fixture', private: true, type: 'module' }),
    'utf8',
  );
  writeFileSync(join(FIXTURE_DIR, 'app/routes/index.tsx'), INDEX_PAGE, 'utf8');
  writeFileSync(join(FIXTURE_DIR, NESTED_MDX_PATH), NESTED_MDX, 'utf8');
  // The framework packages resolve through the workspace package manager's
  // node_modules layout above the fixture; the router entry gets its own link
  // so an app import of the public authoring API resolves from the fixture.
  rmSync(join(FIXTURE_DIR, 'node_modules/@openelement/router'), { force: true });
  symlinkSync('../../../..', join(FIXTURE_DIR, 'node_modules/@openelement/router'), 'dir');
}

interface DevHandle {
  origin: string;
  server: ViteDevServer;
  /** Every payload the dev server pushed to clients (a rescan signals full-reload). */
  hotPayloads: Array<{ type?: string }>;
  fullReloads: () => number;
  close: () => Promise<void>;
}

async function bootDev(): Promise<DevHandle> {
  const server = await createServer({
    root: FIXTURE_DIR,
    logLevel: 'silent',
    configFile: false,
    oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
    server: { host: '127.0.0.1', port: 0, ws: false },
    plugins: openElement({
      routesDir: 'app/routes',
      islandsDir: 'app/islands',
      layout: false,
    }),
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (address === null || address === undefined || typeof address === 'string') {
    await server.close();
    throw new Error('dev server did not bind');
  }
  // Observe the dev channel's pushes without a websocket client: the rescan
  // paths announce a full reload over `server.hot`, which the noop channel
  // accepts when `ws: false` — the HTTP contract is all this test needs.
  const hotPayloads: Array<{ type?: string }> = [];
  const hot = server.hot;
  const originalSend = hot.send;
  hot.send = ((payload: unknown) => {
    hotPayloads.push(payload as { type?: string });
    return originalSend.call(hot, payload as never);
  }) as typeof hot.send;
  return {
    origin: `http://127.0.0.1:${address.port}`,
    server,
    hotPayloads,
    fullReloads: () => hotPayloads.filter((payload) => payload.type === 'full-reload').length,
    close: () => server.close(),
  };
}

async function page(handle: DevHandle, path: string): Promise<{ status: number; body: string }> {
  const response = await fetch(`${handle.origin}${path}`);
  return { status: response.status, body: await response.text() };
}

const handles: DevHandle[] = [];

beforeAll(() => {
  writeFixture();
});

afterAll(async () => {
  for (const handle of handles) await handle.close();
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
});

test('a dev server rooted outside cwd scans routes from the Vite root', async () => {
  // The premise: no chdir anywhere. The project tree is the Vite root and the
  // process cwd is a DIFFERENT directory for the whole test.
  expect(process.cwd()).not.toEqual(FIXTURE_DIR);

  const handle = await bootDev();
  handles.push(handle);

  const index = await page(handle, '/');
  expect(index.status, 'GET /').toEqual(200);
  expect(index.body, 'the startup scan found the route under the Vite root').toContain(
    'the project-root page rendered',
  );
});

test('a route added while dev runs is served after the root-anchored rescan', async () => {
  expect(process.cwd()).not.toEqual(FIXTURE_DIR);

  const handle = await bootDev();
  handles.push(handle);

  writeFileSync(join(FIXTURE_DIR, 'app/routes/added.tsx'), ADDED_PAGE, 'utf8');
  await expect
    .poll(
      async () => {
        const added = await page(handle, '/added');
        return {
          status: added.status,
          rendered: added.body.includes('the added project route rendered'),
        };
      },
      { timeout: 20_000, interval: 150 },
    )
    .toEqual({ status: 200, rendered: true });
  // The root-anchored watcher must not only rescan but also tell the browser to
  // reload: an added route changes the generated entry, which no module HMR can
  // patch in place.
  await expect
    .poll(() => handle.fullReloads(), { timeout: 20_000, interval: 150 })
    .toBeGreaterThanOrEqual(1);
});

test('a route CHANGED while dev runs full-reloads after the root-anchored rescan', async () => {
  expect(process.cwd()).not.toEqual(FIXTURE_DIR);

  const handle = await bootDev();
  handles.push(handle);

  // The startup render proves the watcher's project root is the Vite root.
  const before = await page(handle, '/');
  expect(before.status, 'GET /').toEqual(200);
  expect(before.body).toContain('the project-root page rendered');

  // A content CHANGE (not an add) must take the same descriptor-rescan path:
  // the rescan announces itself with one full reload of the dev channel.
  writeFileSync(
    join(FIXTURE_DIR, 'app/routes/index.tsx'),
    INDEX_PAGE.replace('the project-root page rendered', 'the edited project route rendered'),
    'utf8',
  );
  await expect
    .poll(
      async () => {
        const edited = await page(handle, '/');
        return {
          status: edited.status,
          rendered: edited.body.includes('the edited project route rendered'),
        };
      },
      { timeout: 20_000, interval: 150 },
    )
    .toEqual({ status: 200, rendered: true });
  await expect
    .poll(() => handle.fullReloads(), { timeout: 20_000, interval: 150 })
    .toBeGreaterThanOrEqual(1);

  // Restore the startup page for any later row in this file.
  writeFileSync(join(FIXTURE_DIR, 'app/routes/index.tsx'), INDEX_PAGE, 'utf8');
});

test('a NESTED .mdx route renders 200 with a dev server rooted outside cwd', async () => {
  // Same premise as the rows above: no chdir, the Vite root is the project and
  // the process cwd is elsewhere. A nested `.mdx` route is the case that needs
  // the ROUTE-RELATIVE tag derivation: resolving `app/routes` against the cwd
  // instead of the Vite root derives `getting-started` while the entry's
  // path-derived registration tag is `docs-getting-started`, which used to
  // surface as a request-time 500.
  expect(process.cwd()).not.toEqual(FIXTURE_DIR);

  const handle = await bootDev();
  handles.push(handle);

  const nested = await page(handle, '/docs/getting-started');
  expect(nested.status, 'GET /docs/getting-started').toEqual(200);
  expect(nested.body, 'the nested .mdx page rendered under its route-relative tag').toContain(
    'The nested .mdx route rendered from the project root.',
  );
  // The compiled page's tag and the entry's path-derived registration tag agree:
  // the whole defect was a basename tag (`getting-started`) being compiled while
  // the entry registered the nested one.
  expect(nested.body).toContain('docs-getting-started');
});

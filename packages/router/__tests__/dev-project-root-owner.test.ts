/** The Vite server root differs from cwd throughout the fixture (RK-02). */
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';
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

const docs = ['getting-started', 'overview'] as const;
const nestedTsx = (slug: string, extra = '') => `import { definePage } from '@openelement/router';

export function DocsPage() {
  return (
    <main data-route="docs-${slug}">
      <h1>Nested TSX page</h1>
      <p>The nested route rendered from the project root.${extra}</p>
    </main>
  );
}

export default definePage(DocsPage);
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
  for (const slug of docs)
    writeFileSync(join(FIXTURE_DIR, 'app/routes/docs', slug + '.tsx'), nestedTsx(slug), 'utf8');
  // The framework packages resolve through the workspace package manager's
  // node_modules layout above the fixture; the router entry gets its own link
  // so an app import of the public authoring API resolves from the fixture.
  rmSync(join(FIXTURE_DIR, 'node_modules/@openelement/router'), { force: true });
  symlinkSync('../../../..', join(FIXTURE_DIR, 'node_modules/@openelement/router'), 'dir');
}

interface DevHandle {
  origin: string;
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
    fullReloads: () => hotPayloads.filter((payload) => payload.type === 'full-reload').length,
    close: () => server.close(),
  };
}

async function page(handle: DevHandle, path: string): Promise<{ status: number; body: string }> {
  const response = await fetch(`${handle.origin}${path}`);
  return { status: response.status, body: await response.text() };
}

let handle: DevHandle;

beforeAll(async () => {
  expect(process.cwd()).not.toEqual(FIXTURE_DIR);
  writeFixture();
  handle = await bootDev();
});

afterAll(async () => {
  await handle?.close();
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
});

test('a dev server rooted outside cwd scans routes from the Vite root', async () => {
  const index = await page(handle, '/');
  expect(index.status, 'GET /').toEqual(200);
  expect(index.body, 'the startup scan found the route under the Vite root').toContain(
    'the project-root page rendered',
  );
});

test('a route added while dev runs is served after the root-anchored rescan', async () => {
  const baseline = handle.fullReloads();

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
    .toBeGreaterThan(baseline);
});

test('a route CHANGED while dev runs full-reloads after the root-anchored rescan', async () => {
  const baseline = handle.fullReloads();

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
    .toBeGreaterThan(baseline);
});

test('rapid edits refresh each nested route outside cwd', async () => {
  const get = (slug: string) => page(handle, '/docs/' + slug);
  for (const slug of docs) {
    const nested = await get(slug);
    expect(nested.status).toEqual(200);
    expect(nested.body).toContain('The nested route rendered from the project root.');
    expect(nested.body).toContain('docs-' + slug);
  }
  const baseline = handle.fullReloads();
  for (const slug of docs) {
    writeFileSync(
      join(FIXTURE_DIR, 'app/routes/docs', slug + '.tsx'),
      nestedTsx(slug, ' Edited ' + slug + ' page.'),
    );
  }
  await expect
    .poll(() => handle.fullReloads(), { timeout: 20_000, interval: 150 })
    .toBeGreaterThan(baseline);
  for (const slug of docs) {
    const edited = await get(slug);
    expect(edited.status).toEqual(200);
    expect(edited.body).toContain('Edited ' + slug + ' page.');
  }
});

test('a broken definePage edit reports the build diagnostic and recovers without restarting', async () => {
  const file = join(FIXTURE_DIR, 'app/routes/index.tsx');
  writeFileSync(
    file,
    `import {definePage} from '@openelement/router';
 export default definePage(() => <main>broken</main>);`,
  );
  try {
    await expect
      .poll(async () => (await page(handle, '/')).body, { timeout: 10000 })
      .toContain('OE_ROUTE_SCAN_UNCOMPILED_PAGE_FUNCTION');
    const broken = await page(handle, '/');
    expect(broken.status).toBe(500);
    expect(broken.body).toContain('app/routes/index.tsx');
  } finally {
    writeFileSync(file, INDEX_PAGE);
  }
  await expect
    .poll(async () => (await page(handle, '/')).body, { timeout: 10000 })
    .toContain('the project-root page rendered');
});

test('a direct request during a broken TSX syntax edit reports OEC9000 with source coordinates and recovers', async () => {
  const file = join(FIXTURE_DIR, 'app/routes/index.tsx');
  writeFileSync(
    file,
    `import {definePage} from '@openelement/router';
export function HomePage() {
  return <main><h1>broken;
}
export default definePage(HomePage);`,
  );
  try {
    await expect
      .poll(async () => (await page(handle, '/')).body, { timeout: 10000 })
      .toContain('OEC9000');
    const broken = await page(handle, '/');
    expect(broken.status).toBe(500);
    expect(broken.body).toMatch(/app\/routes\/index\.tsx:\d+:\d+/);
  } finally {
    writeFileSync(file, INDEX_PAGE);
  }
  await expect
    .poll(async () => (await page(handle, '/')).body, { timeout: 10000 })
    .toContain('the project-root page rendered');
});

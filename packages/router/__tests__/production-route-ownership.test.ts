import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { reservePort, runProcess } from '../../../tools/release/consumer-packaged-process.ts';
import {
  startConsumerProcess,
  waitForConsumerServer,
} from '../../../tools/release/consumer-process-tree.ts';
import { registerRequestTimeParityCases } from './request-time-parity-cases.ts';
import {
  bootDevServer,
  bootNitroServer,
  type ServerHandle,
} from './request-time-parity-testlib.ts';

const ROOT = join(import.meta.dirname, '../../..');
const CLI = join(ROOT, 'packages/router/src/cli/cli.ts');
const browserFixture = join(ROOT, 'tests/fixtures/router-request-time');

// The first column names the shared route source. The second pins the action
// bit in the production manifest independently of the emitted entry.
const requestTimePages = [
  ['404', false],
  ['boom', true],
  ['decoupled', false],
  ['fail-unserializable', true],
  ['form', true],
  ['live', false],
  ['ping', true],
  ['set-header', true],
  ['shared', false],
  ['subscribe', true],
  ['unstable', false],
] as const;

let root: string;
let dev: ServerHandle | undefined;
let nitro: ServerHandle | undefined;
let isRequestTimePath: (path: string) => boolean;
const origins = { dev: '', build: '' };

async function write(path: string, content: string) {
  const file = join(root, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content, 'utf8');
}

function page(name: string, content: string): string {
  return `import { definePage } from '@openelement/router';
export function ${name}() { return <main>${content}</main>; }
export default definePage(${name});`;
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'oe-production-route-ownership-'));
  root = await realpath(root);
  await write('package.json', '{"name":"production-route-ownership","type":"module"}');
  await write(
    'vite.config.ts',
    `import { openElement } from '@openelement/router/vite';
export default {
  plugins: openElement({
    layout: false,
    i18n: { locales: ['en', 'zh'], defaultLocale: 'en' },
    middleware: {
      csp: {
        nonce: true,
        policy: "default-src 'self'; script-src 'strict-dynamic'; style-src 'self' 'unsafe-inline'",
      },
      use: ['./app/middleware/outer.ts', './app/middleware/inner.ts'],
    },
  }),
};`,
  );
  await write('app/routes/index.tsx', page('Home', 'Static home'));
  await write('app/routes/docs/index.tsx', page('Docs', 'Default docs'));
  await write('app/routes/zh/docs.tsx', page('ZhDocs', 'Explicit zh docs'));
  await write('app/routes/news/pinned.tsx', page('Pinned', 'Explicit news'));
  await write('app/routes/zh/news/pinned.tsx', page('ZhPinned', 'Explicit zh news'));
  await write('public/api/items/one/index.html', '<p>A static file on the API path</p>');
  await write(
    'app/routes/news/[slug].tsx',
    `import { definePage } from '@openelement/router';
export const getStaticPaths = () => [{ slug: 'pinned' }, { slug: 'other' }];
export function News() { return <main>Generated news</main>; }
export default definePage(News);`,
  );
  await write(
    'app/routes/api/items/[id].ts',
    `export default {
  GET: (_request, { params }) => Response.json({ id: params.id }),
  POST: async (request, { params }) => Response.json({ id: params.id, value: await request.text() }, { status: 201 }),
};`,
  );
  // Stage the closed set of sources used by the HTTP contracts. Both Vite
  // runs see only local copies, including the component the dev test edits.
  for (const file of [
    ...requestTimePages.flatMap(([name]) => [`routes/${name}.tsx`, `components/page-${name}.tsx`]),
    'islands/decoupled-view.tsx',
    'islands/live-counter.tsx',
    'lib/middleware-marker.ts',
    'middleware/inner.ts',
    'middleware/outer.ts',
  ]) {
    const target = join(root, 'app', file);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(browserFixture, 'app', file), target);
  }
  for (const [name, target] of Object.entries({
    '@openelement/router': join(ROOT, 'packages/router'),
    '@openelement/element': join(ROOT, 'packages/element'),
    vite: join(ROOT, 'node_modules/vite'),
    hono: join(ROOT, 'packages/router/node_modules/hono'),
    valibot: await realpath(join(browserFixture, 'node_modules/valibot')),
  })) {
    const link = join(root, 'node_modules', name);
    await mkdir(dirname(link), { recursive: true });
    await symlink(target, link);
  }

  const build = await runProcess(process.execPath, [CLI, 'build'], root, {
    env: { NODE_ENV: 'production' },
    timeoutMs: 75_000,
  });
  if (!build.success) throw new Error(build.output);

  const serverUrl = pathToFileURL(join(root, 'dist/server/index.js')).href;
  const entry = (await import(serverUrl)) as {
    default: (event: { req: Request }) => Promise<Response>;
    isRequestTimePath: (pathname: string) => boolean;
  };
  isRequestTimePath = entry.isRequestTimePath;
  nitro = await bootNitroServer(entry.default);
  origins.build = nitro.base;
  dev = await bootDevServer(root);
  origins.dev = dev.base;
}, 90_000);

afterAll(async () => {
  try {
    await dev?.close();
  } finally {
    try {
      await nitro?.close();
    } finally {
      if (root) await rm(root, { recursive: true, force: true });
    }
  }
});

async function checkApi(send: (path: string, init?: RequestInit) => Promise<Response>) {
  const path = '/api/items/one';
  expect(await (await send(path)).json()).toEqual({ id: 'one' });
  const post = await send(path, { method: 'POST', body: 'hello' });
  expect(post.status).toBe(201);
  expect(await post.json()).toEqual({ id: 'one', value: 'hello' });
  const put = await send(path, { method: 'PUT' });
  expect(put.status).toBe(405);
  expect(put.headers.get('Allow')).toBe('GET, HEAD, POST');
  await put.body?.cancel();
}

type Send = (path: string, init?: RequestInit) => Promise<Response>;

const pages = [
  ['docs', 'Default docs'],
  ['zh/docs', 'Explicit zh docs'],
  ['news/pinned', 'Explicit news'],
  ['news/other', 'Generated news'],
  ['zh/news/pinned', 'Explicit zh news'],
  ['zh/news/other', 'Generated news'],
] as const;

test('oe build keeps file APIs private and dispatches them through the Nitro entry', async () => {
  expect(isRequestTimePath('/api/items/one')).toBe(true);
  expect(isRequestTimePath('/api/items/one/')).toBe(false);
  expect(isRequestTimePath('/docs')).toBe(false);
  const manifest = JSON.parse(
    await readFile(join(root, 'dist/server/server-manifest.json'), 'utf8'),
  );
  expect(manifest.requestTimeRoutes).toEqual([
    ...requestTimePages.map(([name, hasAction]) => ({
      path: `/${name}`,
      filePath: `${name}.tsx`,
      paramNames: [],
      hasAction,
    })),
    { path: '/api/items/:id', filePath: 'api/items/[id].ts' },
  ]);
  await expect(stat(join(root, 'dist-public/server'))).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await publicHtml('api/items/one')).toContain('A static file on the API path');
  const send: Send = (path, init) => fetch(`${origins.build}${path}`, init);
  await checkApi(send);
  await checkPageOwners(send);
});

test('oe start serves file APIs and the sealed page documents', async () => {
  const port = await reservePort();
  const base = `http://127.0.0.1:${port}`;
  await using server = await startConsumerProcess(process.execPath, [CLI, 'start'], {
    cwd: root,
    env: {
      OPEN_ELEMENT_HOST: '127.0.0.1',
      OPEN_ELEMENT_PORT: String(port),
    },
    serverPort: port,
  });
  try {
    await waitForConsumerServer(server, base, 'oe start', 10_000);
    const send: Send = (path, init) => fetch(`${base}${path}`, init);
    await checkApi(send);
    for (const [file] of pages) {
      for (const path of [`/${file}`, `/${file}/`]) {
        const response = await send(path);
        expect(response.status, path).toBe(200);
        expect(await response.text(), path).toBe(await publicHtml(file));
      }
    }
  } catch (error) {
    throw new Error(`oe start verification failed:\n${server.output()}`, { cause: error });
  }
}, 20_000);

function publicHtml(path: string): Promise<string> {
  return readFile(join(root, 'dist-public', path, 'index.html'), 'utf8');
}

async function checkPageOwners(send: Send) {
  for (const [file, content] of pages) {
    expect(await publicHtml(file), file).toContain(content);
    for (const path of [`/${file}`, `/${file}/`]) {
      const response = await send(path);
      expect(response.status, path).toBe(200);
      expect(await response.text(), path).toContain(content);
    }
  }
}

test('development serves the same page owners as Nitro and the sealed output', async () => {
  const send: Send = (path, init) => fetch(`${origins.dev}${path}`, init);
  await checkApi(send);
  await checkPageOwners(send);
});

describe('request-time parity: dev (hono) vs build (Nitro)', () => {
  registerRequestTimeParityCases(origins, () => join(root, 'app/components/page-shared.tsx'));
});

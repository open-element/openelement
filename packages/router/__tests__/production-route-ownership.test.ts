import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { NitroRequestEvent } from '../src/nitro-mount.ts';
import { bootDevServer } from './request-time-parity-testlib.ts';

const ROOT = join(import.meta.dirname, '../../..');
const CLI = join(ROOT, 'packages/router/src/cli/cli.ts');
const run = promisify(execFile);
let root: string;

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
  root = await realpath(await mkdtemp(join(tmpdir(), 'oe-production-route-ownership-')));
  await write('package.json', '{"name":"production-route-ownership","type":"module"}');
  await write(
    'vite.config.ts',
    `import { openElement } from '@openelement/router/vite';
export default { plugins: openElement({ layout: false, i18n: { locales: ['en', 'zh'], defaultLocale: 'en' } }) };`,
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
  for (const [name, target] of [
    ['@openelement/router', 'packages/router'],
    ['@openelement/element', 'packages/element'],
    ['vite', 'node_modules/vite'],
    ['hono', 'packages/router/node_modules/hono'],
  ]) {
    const link = join(root, 'node_modules', name!);
    await mkdir(dirname(link), { recursive: true });
    await symlink(join(ROOT, target!), link);
  }
  await run(process.execPath, [CLI, 'build'], { cwd: root });
}, 90_000);

afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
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
  const serverUrl = pathToFileURL(join(root, 'dist/server/index.js')).href;
  const nitroEntry = (await import(serverUrl)) as {
    default: (event: NitroRequestEvent) => Promise<Response>;
    isRequestTimePath: (pathname: string) => boolean;
  };
  expect(nitroEntry.isRequestTimePath('/api/items/one')).toBe(true);
  expect(nitroEntry.isRequestTimePath('/api/items/one/')).toBe(false);
  expect(nitroEntry.isRequestTimePath('/docs')).toBe(false);
  const manifest = JSON.parse(
    await readFile(join(root, 'dist/server/server-manifest.json'), 'utf8'),
  );
  expect(manifest.requestTimeRoutes).toEqual([
    { path: '/api/items/:id', filePath: 'api/items/[id].ts' },
  ]);
  await expect(stat(join(root, 'dist-public/server'))).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await publicHtml('api/items/one')).toContain('A static file on the API path');
  const send: Send = (path, init) =>
    nitroEntry.default({ req: new Request(`http://localhost${path}`, init) });
  await checkApi(send);
  await checkPageOwners(send);
});

test('oe start serves file APIs and the sealed page documents', async () => {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  if (!address || typeof address === 'string') throw new Error('Expected a loopback port');
  probe.close();
  await once(probe, 'close');
  const server = spawn(process.execPath, [CLI, 'start'], {
    cwd: root,
    env: {
      ...process.env,
      OPEN_ELEMENT_HOST: '127.0.0.1',
      OPEN_ELEMENT_PORT: String(address.port),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = once(server, 'close');
  let logs = '';
  server.stderr.on('data', (chunk) => (logs += String(chunk)));
  try {
    await Promise.race([
      new Promise<void>((resolve) => {
        server.stdout.on('data', (chunk) => {
          logs += String(chunk);
          if (logs.includes(`http://127.0.0.1:${address.port}`)) resolve();
        });
      }),
      closed,
    ]);
    expect(logs).toContain(`http://127.0.0.1:${address.port}`);
    const send = (path: string, init?: RequestInit) =>
      fetch(`http://127.0.0.1:${address.port}${path}`, init);
    await checkApi(send);
    for (const [file] of pages) {
      for (const path of [`/${file}`, `/${file}/`]) {
        const response = await send(path);
        expect(response.status, path).toBe(200);
        expect(await response.text(), path).toBe(await publicHtml(file));
      }
    }
  } catch (error) {
    throw new Error(`oe start verification failed:\n${logs}`, { cause: error });
  } finally {
    server.kill();
    await closed;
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
  const dev = await bootDevServer(root);
  try {
    const send: Send = (path, init) => fetch(`${dev.base}${path}`, init);
    await checkApi(send);
    await checkPageOwners(send);
  } finally {
    await dev.close();
  }
});

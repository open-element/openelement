/**
 * O7: a non-erasable TypeScript app config (`enum`) must work for `oe build`
 * and `oe dev` on every runtime.
 *
 * Node 24's native TypeScript loader is strip-only and rejects an enum;
 * Node 22.12 has no native TypeScript loader at all. The shared
 * `loadAppConfigFromFile` helper retries Vite's bundle loader in both cases.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build, createLogger, createServer } from 'vite';
import { afterAll, expect, test } from 'vitest';
import { openElement } from '../src/vite/index.ts';
import { checkPublishOutput } from '../src/vite/internal/publish-manifest.ts';
import { listenDevServer, type ServerHandle } from './request-time-parity-testlib.ts';

const roots: string[] = [];
const handles: ServerHandle[] = [];
afterAll(async () => {
  for (const handle of handles.splice(0)) await handle.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const CONFIG = `enum Title {
  Name = 'enum-title-from-config',
}

export default {
  head: {
    title: Title.Name,
  },
  middleware: {
    corsOrigin: 'https://enum.example',
  },
};
`;

function createProject(): string {
  const fixtures = join(import.meta.dirname, '../__test_fixtures__');
  mkdirSync(fixtures, { recursive: true });
  const root = mkdtempSync(join(fixtures, 'enum-config-'));
  roots.push(root);
  mkdirSync(join(root, 'app/routes'), { recursive: true });
  mkdirSync(join(root, 'node_modules/@openelement'), { recursive: true });
  symlinkSync('../../../..', join(root, 'node_modules/@openelement/router'), 'dir');
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'enum-config-fixture', private: true, type: 'module' }),
  );
  writeFileSync(join(root, 'openelement.config.ts'), CONFIG);
  writeFileSync(
    join(root, 'app/routes/index.tsx'),
    'export default function Home() { return <main data-enum-config-home>home</main>; }\n',
  );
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

test('non-erasable enum app config builds with the configured title', async () => {
  const root = createProject();
  await withProductionEnv(() =>
    build({
      configFile: false,
      root,
      logLevel: 'silent',
      customLogger: createLogger('error'),
      plugins: [openElement()],
    } as never),
  );
  const html = await readFile(join(root, 'dist-public/index.html'), 'utf8');
  expect(html).toContain('<title>enum-title-from-config</title>');
  expect(html).toContain('data-enum-config-home');
  expect(checkPublishOutput(join(root, 'dist')).corsOriginConfigured).toBe(true);
}, 120_000);

test('non-erasable enum app config serves in dev with the configured title', async () => {
  const root = createProject();
  const previousCwd = process.cwd();
  const previousNodeEnv = process.env.NODE_ENV;
  process.chdir(root);
  process.env.NODE_ENV = 'development';
  let server: Awaited<ReturnType<typeof createServer>> | undefined;
  try {
    server = await createServer({
      root,
      logLevel: 'silent',
      configFile: false,
      oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
      server: { middlewareMode: true, ws: false },
      plugins: openElement(),
    });
    const handle = await listenDevServer(server);
    handles.push(handle);
    const response = await fetch(`${handle.base}/`);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('<title>enum-title-from-config</title>');
    expect(html).toContain('data-enum-config-home');
  } finally {
    process.chdir(previousCwd);
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (server && !handles.length) await server.close();
  }
}, 120_000);

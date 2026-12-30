/**
 * O7/R-11 static serving: a pure-static build with `base: '/sub/'` records the
 * deployment base in the verified publish manifest, so `oe start` and
 * `oe start --mode=preview` serve `/sub/` and `/sub/about` from the base-less
 * public tree instead of answering 404.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build, createLogger } from 'vite';
import { afterAll, expect, test } from 'vitest';
import { openElement } from '../src/vite/index.ts';
import { checkPublishOutput } from '../src/vite/internal/publish-manifest.ts';
import { reservePort } from '../../../tools/release/consumer-packaged-process.ts';
import {
  startConsumerProcess,
  waitForConsumerServer,
} from '../../../tools/release/consumer-process-tree.ts';

const startCli = join(import.meta.dirname, '../src/cli/start.ts');
const tempRoots: string[] = [];
afterAll(async () => {
  for (const root of tempRoots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function project(files: Record<string, string>): Promise<string> {
  const parent = join(import.meta.dirname, '../../../www/.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'base-static-'));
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

async function bootCli(
  root: string,
  args: string[],
  env: Record<string, string>,
  port: number,
): Promise<{ base: string; close: () => Promise<void> }> {
  const server = await startConsumerProcess(process.execPath, args, { cwd: root, env });
  const base = `http://127.0.0.1:${port}`;
  try {
    await waitForConsumerServer(server, `${base}/sub/`, 'oe start', 10_000);
  } catch (error) {
    await server[Symbol.asyncDispose]();
    throw error;
  }
  return { base, close: () => server[Symbol.asyncDispose]() };
}

test('pure-static oe start and preview serve the build under base /sub/', async () => {
  const root = await project({
    'app/routes/index.tsx':
      'export default function Home() { return <main data-home>home</main>; }\n',
    'app/routes/about.tsx':
      'export default function About() { return <main data-about>about</main>; }\n',
  });
  await withProductionEnv(() =>
    build({
      configFile: false,
      root,
      base: '/sub/',
      logLevel: 'silent',
      customLogger: createLogger('error'),
      plugins: [openElement({ layout: false, tailwind: false })],
    } as never),
  );
  const published = checkPublishOutput(join(root, 'dist'));
  expect(published.base).toBe('/sub');
  expect(published.corsOriginConfigured).toBe(false);
  expect(await readFile(join(root, 'dist-public/index.html'), 'utf8')).toContain('data-home');

  const startPort = await reservePort();
  const started = await bootCli(
    root,
    [startCli],
    {
      NODE_ENV: 'production',
      OPEN_ELEMENT_HOST: '127.0.0.1',
      OPEN_ELEMENT_PORT: String(startPort),
    },
    startPort,
  );
  try {
    const rootPage = await fetch(`${started.base}/sub/`);
    expect(rootPage.status).toBe(200);
    expect(await rootPage.text()).toContain('data-home');
    const about = await fetch(`${started.base}/sub/about`);
    expect(about.status).toBe(200);
    expect(await about.text()).toContain('data-about');
    const trailing = await fetch(`${started.base}/sub/about/`);
    expect(trailing.status).toBe(200);
    expect(await trailing.text()).toContain('data-about');
  } finally {
    await started.close();
  }

  const previewPort = await reservePort();
  const previewed = await bootCli(
    root,
    [startCli, '--mode=preview', '--port', String(previewPort), '--host', '127.0.0.1'],
    { NODE_ENV: 'production' },
    previewPort,
  );
  try {
    const rootPage = await fetch(`${previewed.base}/sub/`);
    expect(rootPage.status).toBe(200);
    expect(await rootPage.text()).toContain('data-home');
    const about = await fetch(`${previewed.base}/sub/about`);
    expect(about.status).toBe(200);
    expect(await about.text()).toContain('data-about');
  } finally {
    await previewed.close();
  }
}, 120_000);

test('full-stack oe start under base serves static and request-time pages with public URLs', async () => {
  const root = await project({
    'app/routes/index.tsx':
      'export default function Home() { return <main data-home>home</main>; }\n',
    'app/routes/about.tsx':
      'export default function About() { return <main data-about>about</main>; }\n',
    'app/routes/panel.tsx': `export const render = 'dynamic';
export function loader(context: { request: Request; url: URL; searchParams: URLSearchParams }) {
  return {
    path: context.url.pathname,
    requestUrl: context.request.url,
    q: context.searchParams.get('q') ?? 'none',
  };
}
export default function Panel({ data }: { data: { path: string; requestUrl: string; q: string } }) {
  return <main data-panel>{data.path + '|' + data.requestUrl + '|' + data.q}</main>;
}
`,
  });
  await withProductionEnv(() =>
    build({
      configFile: false,
      root,
      base: '/sub/',
      logLevel: 'silent',
      customLogger: createLogger('error'),
      plugins: [openElement({ layout: false, tailwind: false })],
    } as never),
  );
  expect(checkPublishOutput(join(root, 'dist')).base).toBe('/sub');

  const port = await reservePort();
  const started = await bootCli(
    root,
    [startCli],
    {
      NODE_ENV: 'production',
      OPEN_ELEMENT_HOST: '127.0.0.1',
      OPEN_ELEMENT_PORT: String(port),
    },
    port,
  );
  try {
    // The prerendered static document is found by stripping the base for
    // static lookup only.
    const about = await fetch(`${started.base}/sub/about`);
    expect(about.status).toBe(200);
    expect(await about.text()).toContain('data-about');
    // Request-time routes still receive the public Request URL.
    const panel = await fetch(`${started.base}/sub/panel?q=hi`);
    expect(panel.status).toBe(200);
    expect(await panel.text()).toContain(`/sub/panel|${started.base}/sub/panel?q=hi|hi`);
  } finally {
    await started.close();
  }
}, 120_000);

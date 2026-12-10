/**
 * @openelement/router — static-only build output contract (#953, #954).
 *
 * Builds the static-only fixture (no renderIntent 'dynamic' routes) and pins
 * the deployable tree:
 *   - #953: no dist/server is emitted for a pure-static project, so the
 *     `cli/start --mode=preview` gate accepts the output and preview
 *     actually serves it (previously the leftover SSR bundle directory made
 *     preview look unsupported).
 *   - #954: an app/routes/*.mdx page is discovered by the route scanner and
 *     prerendered with real content.
 *
 * The fixture is rebuilt from current sources. The same build checks the
 * transition stylesheet and supplies the release fixture checker's mutants.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { dirname, join } from 'node:path';
import { assertZeroIslandOutput } from '../../../tests/fixtures/router-static-only/check-zero-island.ts';
import type { PageIslandManifest } from '../src/vite/internal/ssg/island-manifest.ts';

const fixtureDir = join(import.meta.dirname!, '../../../tests/fixtures/router-static-only');
const distDir = join(fixtureDir, 'dist');

async function removeDist(): Promise<void> {
  await rm(distDir, { recursive: true, force: true });
}

beforeAll(async () => {
  await removeDist();
  const build = spawn(
    process.execPath,
    [join(fixtureDir, '../../../packages/router/src/cli/build.ts')],
    { cwd: fixtureDir },
  );
  const [outChunks, errChunks, code] = await Promise.all([
    Array.fromAsync(build.stdout),
    Array.fromAsync(build.stderr),
    new Promise<number | null>((resolve, reject) => {
      build.once('error', reject);
      build.once('exit', resolve);
    }),
  ]);
  const logs = Buffer.concat([...outChunks, ...errChunks]).toString();
  expect(code, `static-only fixture build failed:\n${logs}`).toEqual(0);
});

afterAll(removeDist);

test('static-only build: no dist/server, mdx route prerendered (#953, #954)', async () => {
  // #953: pure-static projects must not ship the build-time SSR bundle.
  expect(
    await stat(join(distDir, 'server'))
      .then(() => true)
      .catch(() => false),
    'pure-static build must not emit dist/server',
  ).toEqual(false);

  // #954: the .mdx route is discovered and prerendered with real content.
  const mdxHtml = await readFile(join(distDir, 'mdx-page', 'index.html'), 'utf8');
  expect(mdxHtml).toContain('MDX route page');

  // RK-02-MDX: a NESTED .mdx route pins the route-RELATIVE tag end-to-end. The
  // route-relative derivation anchors at the build's resolved root on both the
  // lowering and the generated-element site resolver; a basename/cwd derivation
  // would emit a different tag than the entry registers and the SSG build could
  // not render this page (`dist/docs/nested-page/index.html` would be missing or
  // carry the wrong element).
  const nestedHtml = await readFile(join(distDir, 'docs', 'nested-page', 'index.html'), 'utf8');
  expect(nestedHtml).toContain('<docs-nested-page');
  expect(nestedHtml).toContain('Nested MDX route page');
});

test('static-only build renders a guarded server page and escapes local text', async () => {
  const html = await readFile(join(distDir, 'guarded', 'index.html'), 'utf8');
  expect(html).toContain('<p id="total">27</p>');
  expect(html).toContain('<p id="note">&lt;b&gt;quote&lt;/b&gt;</p>');
  expect(html).not.toContain('<script');
});

test('static-only build ships zero client runtime and links its transition stylesheet', async () => {
  assertZeroIslandOutput(distDir);
  const publicDir = join(fixtureDir, 'dist-public');
  for (const path of ['index.html', 'about/index.html', 'mdx-page/index.html']) {
    const html = await readFile(join(publicDir, path), 'utf8');
    expect(html).not.toMatch(/<(?:script|style)\b|\sstyle\s*=/i);
    const link = html.match(
      /<link rel="stylesheet" href="\/(assets\/open-view-transition-[a-f0-9]{12}\.css)"/,
    );
    expect(link, path).not.toBeNull();
    const css = await readFile(join(publicDir, link![1]!), 'utf8');
    expect(css).toContain('@view-transition { navigation: auto; }');
  }
});

test('static-only build: preview mode serves the output (#953)', async () => {
  const freePort = await new Promise<number>((resolve) => {
    const probe = createServer();
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });

  const startCli = join(import.meta.dirname!, '../src/cli/start.ts');
  let server: ChildProcess | undefined;
  try {
    server = spawn(
      process.execPath,
      [startCli, '--mode=preview', '--port', String(freePort), '--host', '127.0.0.1'],
      {
        cwd: fixtureDir,
        stdio: 'ignore',
      },
    );

    let response: Response | undefined;
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        response = await fetch(`http://127.0.0.1:${freePort}/`);
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
    expect(response, 'preview mode did not come up for a pure-static project (#953)').toBeTruthy();
    expect(response.status).toEqual(200);
    await response.body?.cancel();
  } finally {
    try {
      server?.kill('SIGTERM');
    } catch {
      // The process may have already exited.
    }
    if (server) {
      await new Promise<void>((resolve) => {
        server!.once('exit', () => resolve());
        setTimeout(resolve, 5000).unref();
      });
    }
    // Preview serves dist/ in its own process (no `vite preview` grandchild
    // since the static-contract unification), so SIGTERM above ends it.
  }
});

const islandManifest: PageIslandManifest = {
  route: '/',
  islands: [
    {
      tagName: 'mutant-island',
      chunkUrl: '/client/islands/mutant-island.js',
      strategy: 'idle',
      layer: 'dsd-static',
    },
  ],
  builtAt: '1970-01-01T00:00:00.000Z',
};

test.each([
  {
    file: 'island-manifests/mutant.json',
    addition: JSON.stringify(islandManifest),
    error: 'emitted dist/island-manifests',
  },
  {
    file: 'index.html',
    addition: '<link rel="modulepreload" href="/client/element-runtime-mutant.js">',
    error: 'document dist/index.html references a client asset',
  },
  {
    file: 'about/index.html',
    addition: '<link rel="prefetch" as="fetch" href="/assets/mutant-island.js">',
    error: 'document dist/about/index.html references a client asset',
  },
  {
    file: 'mdx-page/index.html',
    addition: '<script type="module" src="/client/client.js"></script>',
    error: 'document dist/mdx-page/index.html contains a script tag',
  },
  {
    file: 'assets/element-runtime-mutant.js',
    addition: 'export {};',
    error: 'emitted JavaScript at dist/assets/element-runtime-mutant.js',
  },
])('zero-island checker rejects a mutation to $file (#1633)', async ({ file, addition, error }) => {
  const mutatedDist = await mkdtemp(join(tmpdir(), 'oe-zero-island-'));
  try {
    await cp(distDir, mutatedDist, { recursive: true });
    const output = join(mutatedDist, file);
    await mkdir(dirname(output), { recursive: true });
    const content = file.endsWith('.html')
      ? (await readFile(output, 'utf8')).replace('</head>', `${addition}</head>`)
      : addition;
    await writeFile(output, content);
    expect(() => assertZeroIslandOutput(mutatedDist)).toThrow(error);
  } finally {
    await rm(mutatedDist, { recursive: true, force: true });
  }
});

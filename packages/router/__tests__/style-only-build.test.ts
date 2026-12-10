/**
 * @openelement/router — style-only client build (alpha15 S lane, S-C2/S-12).
 *
 * An app whose components are ALL server-rendered — no islands, no
 * `data-open-enhance` forms, no Tailwind — still owns authored `.css` sheets,
 * and the SSR build declares every URL-addressable sheet as a resource. Phase 2
 * (the client build) is the protocol's ONE emission owner, so it must run for
 * such an app even though nothing is delivered to the browser:
 *
 *   - the sheet is emitted as a content-addressed asset and declared by a
 *     marked `<link>` in the prerendered page (never inlined);
 *   - NO client JavaScript ships: the generated entry is the island-free
 *     placeholder, the build's JS half is dropped, and the pinned
 *     zero-client-JS shape (dist/client absent) stays exactly as it is for an
 *     app that owns no sheet at all (`static-only-build.test.ts`).
 *
 * RED before the fix: the orchestrator skipped Phase 2 entirely for this app
 * shape, so Phase 3 failed closed on every sheet with
 * `OE_CLIENT_BUILD_STYLE_ASSET_UNREGISTERED` (reproduced on the packed
 * non-root-base fixture; the fix adds the server-rendered-pages term to the
 * Phase 2 gate and the style-only emission path in buildClient).
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';

const REPO_ROOT = join(import.meta.dirname!, '..', '..', '..');
const ROUTER_BUILD_CLI = join(REPO_ROOT, 'packages', 'router', 'src', 'cli', 'build.ts');

const fixtureRoots: string[] = [];
let appDir: string;
let buildLogs = '';

async function write(joinedPath: string, content: string): Promise<void> {
  await mkdir(joinedPath.slice(0, joinedPath.lastIndexOf('/')), { recursive: true });
  await writeFile(joinedPath, content, 'utf8');
}

/** The server-only app: one light-root page component with its own sheet. */
async function createServerOnlyFixture(authoredSheet: boolean): Promise<string> {
  const created = await mkdtemp(join(tmpdir(), 'oe-style-only-'));
  const root = await realpath(created);
  fixtureRoots.push(created);
  const appDirPath = join(root, 'app');
  const projectDir = join(appDirPath, 'site');

  await write(
    join(appDirPath, 'package.json'),
    JSON.stringify({ name: 'oe-style-only-proof', private: true, type: 'module' }),
  );
  await write(
    join(appDirPath, 'vite.config.ts'),
    [
      "import { openElement } from '@openelement/router/vite';",
      "import { defineConfig } from 'vite';",
      '',
      "export default defineConfig({ root: 'site', base: '/', plugins: [openElement()] });",
      '',
    ].join('\n'),
  );
  await write(
    join(projectDir, 'app', 'components', 'server-only-page.css'),
    '.server-only-rule { color: rgb(1, 2, 3); }\n',
  );
  // GENERATED lane (F16: class → function). The class form was
  // `@element('server-only-page', { root: 'light' })` with
  // `static override styles = [pageStyles]`; the sidecar spells `root: 'light'`
  // explicitly and its `styles` list replaces the CSS import array. A LIGHT
  // generated element has no DSD host producer, so it cannot be a page ROOT —
  // the route below is a SERVER FUNCTION PAGE and this component is a page-local
  // STATIC component, which keeps the app island-free (zero client JS) while the
  // light root still declares its sheet as a document resource.
  await write(
    join(projectDir, 'app', 'components', 'server-only-page.tsx'),
    [
      "import { defineIslandConfig } from '@openelement/router';",
      '',
      'export const openElement = defineIslandConfig({',
      "  tag: 'server-only-page',",
      "  root: 'light',",
      ...(authoredSheet ? ["  styles: ['./server-only-page.css'],"] : []),
      '});',
      '',
      'export default function ServerOnlyPage() {',
      "  return <p class='server-only-rule'>server only</p>;",
      '}',
      '',
    ].join('\n'),
  );
  // A SERVER FUNCTION PAGE: its output is document content, so the light child's
  // sheet is the document's resource and the app ships no client JavaScript. The
  // lane admits only an EXPORTED JSX-returning function of this module.
  await write(
    join(projectDir, 'app', 'routes', 'index.tsx'),
    [
      "import { definePage } from '@openelement/router';",
      "import '../components/server-only-page.tsx';",
      '',
      'export function StyleOnlyPage() {',
      '  return <server-only-page></server-only-page>;',
      '}',
      '',
      "export default definePage(StyleOnlyPage, { head: { title: 'Style-only build proof' } });",
      '',
    ].join('\n'),
  );

  await mkdir(join(appDirPath, 'node_modules', '@openelement'), { recursive: true });
  await symlink(
    join(REPO_ROOT, 'packages', 'router'),
    join(appDirPath, 'node_modules', '@openelement', 'router'),
  );
  await symlink(
    join(REPO_ROOT, 'packages', 'element'),
    join(appDirPath, 'node_modules', '@openelement', 'element'),
  );
  await symlink(join(REPO_ROOT, 'node_modules', 'vite'), join(appDirPath, 'node_modules', 'vite'));
  await symlink(
    join(REPO_ROOT, 'packages', 'router', 'node_modules', 'hono'),
    join(appDirPath, 'node_modules', 'hono'),
  );
  return appDirPath;
}

async function buildFixture(cwd: string): Promise<string> {
  let logs = '';
  const build = spawn(process.execPath, [ROUTER_BUILD_CLI], { cwd });
  build.stdout.on('data', (chunk) => (logs += chunk));
  build.stderr.on('data', (chunk) => (logs += chunk));
  const code = await new Promise<number>((resolve) => build.on('close', (c) => resolve(c ?? -1)));
  expect(code, `server-only fixture build failed:\n${logs}`).toEqual(0);
  return logs;
}

beforeAll(async () => {
  appDir = await createServerOnlyFixture(true);
  buildLogs = await buildFixture(appDir);
}, 240_000);

afterAll(async () => {
  for (const root of fixtureRoots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

test('an island-free app emits its server-rendered sheet as an external asset', async () => {
  const assetsDir = join(appDir, 'site', 'dist', 'client', 'assets');
  const cssFiles = (await readdir(assetsDir)).filter((name) => name.endsWith('.css'));
  expect(cssFiles, 'the server-rendered sheet was emitted').toHaveLength(1);
  const body = await readFile(join(assetsDir, cssFiles[0]!), 'utf8');
  expect(body, 'the emitted bytes are the authored sheet, @scope-projected').toContain(
    '@scope (server-only-page)',
  );
  expect(body).toContain('.server-only-rule');

  const html = await readFile(join(appDir, 'site', 'dist', 'index.html'), 'utf8');
  const declared = [
    ...html.matchAll(/<link rel="stylesheet" href="([^"]+)" data-oe-static-styles \/>/g),
  ].map((match) => match[1]!);
  expect(declared, 'the page declares the emitted asset as a marked link').toContain(
    `/client/assets/${cssFiles[0]!}`,
  );
  expect(html, 'no framework inline stylesheet').not.toContain('<style data-oe-static-styles>');
});

test('the style-only build ships no client JavaScript', () => {
  expect(
    existsSync(join(appDir, 'site', 'dist', 'client', 'islands')),
    'no island bundle may be emitted for an island-free app',
  ).toBe(false);
  expect(
    existsSync(join(appDir, 'site', 'dist', 'island-manifests')),
    'no island manifest pass runs without a client manifest',
  ).toBe(false);
  expect(buildLogs, 'the emission stage ran and reported itself').toContain(
    'Style-only emission complete',
  );
});

test('without a declared sheet a nested Vite root emits no client directory', async () => {
  const cwd = await createServerOnlyFixture(false);
  await buildFixture(cwd);

  const dist = join(cwd, 'site', 'dist');
  const html = await readFile(join(dist, 'index.html'), 'utf8');
  expect(html).toContain('server only');
  expect(html).not.toContain('<script');
  expect(existsSync(join(dist, 'client'))).toBe(false);
  expect(existsSync(join(dist, 'island-manifests'))).toBe(false);
  expect(existsSync(join(cwd, 'dist'))).toBe(false);
}, 120_000);

test('rebuilding a site as API-only keeps the server and drops the previous client output', async () => {
  const cwd = await createServerOnlyFixture(true);
  await buildFixture(cwd);
  const dist = join(cwd, 'site', 'dist');
  const routes = join(cwd, 'site', 'app', 'routes');
  expect(existsSync(join(dist, 'client', 'assets'))).toBe(true);
  await rm(join(routes, 'index.tsx'));
  await write(
    join(routes, 'api', 'probe.ts'),
    "export default { GET: () => new Response('api only') };",
  );

  const logs = await buildFixture(cwd);
  expect(logs).not.toContain('[2/3] Client island build');
  expect(existsSync(join(dist, 'client'))).toBe(false);
  expect(existsSync(join(dist, 'island-manifests'))).toBe(false);
  expect(existsSync(join(dist, 'index.html'))).toBe(false);
  const manifest = JSON.parse(await readFile(join(dist, 'server', 'server-manifest.json'), 'utf8'));
  expect(manifest.requestTimeRoutes).toEqual([{ path: '/api/probe', filePath: 'api/probe.ts' }]);
  const server = await import(pathToFileURL(join(dist, 'server', 'index.js')).href);
  const response = await server.default({ req: new Request('http://example.test/api/probe') });
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('api only');
}, 120_000);

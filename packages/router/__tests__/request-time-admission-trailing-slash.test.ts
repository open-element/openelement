/**
 * @openelement/router - request-time admission must tolerate trailing slashes.
 *
 * The production build emits `dist/server/index.js` from
 * renderRequestTimeServerModule (ssg-helpers.ts). It exports the admission
 * predicate `isRequestTimePath(pathname)`, and the static dispatcher
 * (`dispatchRequest` in static-serve.ts) reaches the server entry for a GET
 * only when that predicate admits the RAW pathname; otherwise it tries the
 * static files first. WHATWG URLPattern is strict about a trailing slash, so a
 * route declared `/live` does NOT admit `/live/` - and when a stale static
 * artifact `live/index.html` is left in `dist`, `GET /live/` is served that
 * stale artifact instead of reaching the request-time route.
 *
 * Product ruling: BOTH spellings of every request-time route must be admitted
 * (declared `/live` admits `/live` and `/live/`; declared `/docs/` admits
 * `/docs/` and `/docs`). Tolerating the slash must not become prefix matching:
 * `/live/x` and `/liv` stay unadmitted.
 *
 * Both forms run through the REAL generated module (never a hand-written
 * predicate): the consumer form proves the defect end-to-end through
 * dispatchRequest, the predicate form pins the exact admission table.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dispatchRequest } from '../src/vite/internal/static-serve.ts';
import { renderRequestTimeServerModule } from '../src/vite/internal/ssg/ssg-helpers.ts';

/** The shape of the generated entry this suite consumes (static-serve.ts contract). */
interface GeneratedEntry {
  default: (event: { req: Request; env?: Record<string, string> }) => Promise<Response>;
  isRequestTimePath: (pathname: string) => boolean;
}

const STALE_ARTIFACT = '<h1>stale artifact</h1>';

/**
 * Materialize a real `dist/server` entry for `routes` under `distDir`, next to
 * the sibling stubs the generated module imports (`./entry.js`,
 * `./client-assets.js`). The entry stub answers `server:<pathname>` so the
 * response body proves the request reached the server entry.
 */
async function generateRequestTimeServer(
  distDir: string,
  routes: Array<{ path: string }>,
): Promise<GeneratedEntry> {
  const serverDir = join(distDir, 'server');
  await mkdir(serverDir, { recursive: true });
  await writeFile(
    join(serverDir, 'entry.js'),
    'export const openElementHandler = (request) =>\n' +
      "  new Response('server:' + new URL(request.url).pathname);\n" +
      'export function __setRequestTimeClientScript() {}\n',
  );
  await writeFile(
    join(serverDir, 'client-assets.js'),
    "export const clientAssets = { entry: '', islands: {}, shared: [] };\n",
  );
  await writeFile(join(serverDir, 'index.js'), renderRequestTimeServerModule(routes));
  const mod = (await import(pathToFileURL(join(serverDir, 'index.js')).href)) as GeneratedEntry;
  expect(typeof mod.default, 'generated entry must export the default Nitro-style handler').toEqual(
    'function',
  );
  expect(
    typeof mod.isRequestTimePath,
    'generated entry must export isRequestTimePath (admission only, #1215)',
  ).toEqual('function');
  return mod;
}

describe('request-time admission tolerates trailing slashes: consumer form (dispatchRequest + real generated entry)', () => {
  let dist = '';
  /** A dist tree with no static artifact at all: the miss path's control. */
  let bareDist = '';
  let serverMod: GeneratedEntry;

  beforeAll(async () => {
    dist = await mkdtemp(join(tmpdir(), 'oe-rt-slash-dist-'));
    serverMod = await generateRequestTimeServer(dist, [{ path: '/live' }, { path: '/blog/:slug' }]);
    // Stale static artifacts from an earlier build: exactly the production
    // shape of the defect. Both sit under a request-time route.
    await mkdir(join(dist, 'live'), { recursive: true });
    await writeFile(join(dist, 'live', 'index.html'), STALE_ARTIFACT);
    await mkdir(join(dist, 'blog', 'x'), { recursive: true });
    await writeFile(join(dist, 'blog', 'x', 'index.html'), STALE_ARTIFACT);
    bareDist = await mkdtemp(join(tmpdir(), 'oe-rt-slash-bare-'));
  });

  afterAll(async () => {
    if (dist) await rm(dist, { recursive: true, force: true });
    if (bareDist) await rm(bareDist, { recursive: true, force: true });
  });

  const get = (pathname: string, distDir: string = dist): Promise<Response> =>
    dispatchRequest(new Request(`http://example.test${pathname}`), { distDir, serverMod });

  test('RED: GET /live/ must reach the server entry although a stale live/index.html exists', async () => {
    const response = await get('/live/');
    expect(await response.text()).toEqual('server:/live/');
  });

  test('RED: GET /blog/x/ must reach the server entry although a stale blog/x/index.html exists', async () => {
    const response = await get('/blog/x/');
    expect(await response.text()).toEqual('server:/blog/x/');
  });

  test('CONTROL: GET /live (the declared spelling) reaches the server entry despite the stale artifact', async () => {
    const response = await get('/live');
    expect(await response.text()).toEqual('server:/live');
  });

  test('CONTROL: an unadmitted static miss (GET /other, no artifact anywhere) still falls through to the server entry', async () => {
    const response = await get('/other', bareDist);
    expect(await response.text()).toEqual('server:/other');
  });

  test('CONTROL: GET /live/ with NO stale artifact reaches the server entry today - the artifact alone is what stands in the way', async () => {
    const response = await get('/live/', bareDist);
    expect(await response.text()).toEqual('server:/live/');
  });
});

describe('request-time admission tolerates trailing slashes: predicate form (isRequestTimePath from the real generated entry)', () => {
  let dir = '';
  let isRequestTimePath: (pathname: string) => boolean;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'oe-rt-slash-pred-'));
    const mod = await generateRequestTimeServer(dir, [
      { path: '/live' },
      { path: '/blog/:slug' },
      // Declared WITH a trailing slash: its slash-less twin must be admitted too.
      { path: '/docs/' },
    ]);
    isRequestTimePath = mod.isRequestTimePath;
  });

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  test.each([
    { pathname: '/live/', declared: '/live' },
    { pathname: '/blog/x/', declared: '/blog/:slug' },
    { pathname: '/docs', declared: '/docs/' },
  ])(
    'RED: isRequestTimePath("$pathname") === true (route declared "$declared")',
    ({ pathname }) => {
      expect(isRequestTimePath(pathname)).toEqual(true);
    },
  );

  test.each(['/live', '/blog/x', '/docs/'])(
    'CONTROL: the declared spelling "%s" stays admitted',
    (pathname) => {
      expect(isRequestTimePath(pathname)).toEqual(true);
    },
  );

  test.each(['/live/x', '/liv', '/blog', '/blog/x/y', '/other', '/other/'])(
    'CONTROL: "%s" is not a request-time path (the fix must not become prefix matching)',
    (pathname) => {
      expect(isRequestTimePath(pathname)).toEqual(false);
    },
  );
});

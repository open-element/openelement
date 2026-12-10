/**
 * RK-09 — dev regression: a sheet consumed BOTH as a style edge and through an
 * ordinary import must update both consumers on one edit (batch 3b clearance).
 *
 * `handleHotUpdate` used to short-circuit ANY `.css` file that carried at least
 * one style edge: it refreshed the edge adapters and returned `[]`, which told
 * Vite "no modules to update" and swallowed the normal CSS HMR of a plain
 * `import './sheet.css'` from the same file. The file-level `return []` is only
 * safe when EVERY module that reads the sheet reads it through the style-edge
 * channel.
 *
 * This row boots a real dev server over one generated island whose declared
 * sheet (`styles: ['./shared.css']`, a style edge) and one plain consumer
 * module (`import '../islands/shared.css'`) name the SAME file, primes both
 * channels, edits the sheet, and asserts BOTH updates are pushed:
 *
 * - a `js-update` for the authored-sheet adapter (the style-edge channel);
 * - a `css-update` for the ordinary import (Vite's normal CSS HMR);
 * - never a full reload.
 */
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { createServer, type ViteDevServer } from 'vite';
import { expect, test } from 'vitest';
import { styleRequestModuleId } from '../src/vite/internal/style-requests.ts';
import { styleAssetGraphId } from '../src/vite/internal/style-assets-identity.ts';
import { openElement } from '../src/vite/index.ts';

const ROUTER_ROOT = resolve(import.meta.dirname!, '..');
const FIXTURES = join(ROUTER_ROOT, '__test_fixtures__');

const ISLAND_FILE_NAME = 'hmr-dual-card.tsx';
const ISLAND_TAG = 'hmr-dual-card';

const ISLAND_SOURCE = `import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  hydrate: 'load',
  ssr: true,
  dsd: true,
  tag: '${ISLAND_TAG}',
  root: 'shadow',
  styles: ['./shared.css'],
  properties: {
    label: { default: '' },
  },
});

export default function HmrDualCard(props: { label: string }) {
  return <article class="card">{props.label}</article>;
}
`;

/** The ORDINARY consumer: a plain module importing the same sheet Vite-style. */
const PLAIN_CONSUMER_SOURCE = `import '../islands/shared.css';

export const plainConsumer = 'plain';
`;

const ROUTE_SOURCE = `import { definePage } from '@openelement/router';
import '../islands/${ISLAND_FILE_NAME}';

export function HmrDualPage() {
  return <main id="hmr-dual-page"><${ISLAND_TAG} label="one"></${ISLAND_TAG}></main>;
}

export default definePage(HmrDualPage);
`;

const SHEET_SOURCE = `.card {
  --dual-tone: rgb(11, 22, 33);
  color: var(--dual-tone);
}
`;

interface Fixture {
  readonly root: string;
  readonly islandFile: string;
  readonly plainFile: string;
  readonly sheetFile: string;
}

async function createFixture(): Promise<Fixture> {
  await mkdir(FIXTURES, { recursive: true });
  const root = await realpath(await mkdtemp(join(FIXTURES, 'dev-css-dual-consumer-')));
  for (const dir of ['app/routes', 'app/islands', 'app/styles', 'node_modules/@openelement']) {
    await mkdir(join(root, dir), { recursive: true });
  }
  await symlink(ROUTER_ROOT, join(root, 'node_modules/@openelement/router'), 'dir');
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({ name: 'dev-css-dual-consumer-app', private: true, type: 'module' }),
  );
  await writeFile(join(root, 'index.html'), '<html><body></body></html>');
  const islandFile = join(root, 'app/islands', ISLAND_FILE_NAME);
  const plainFile = join(root, 'app/styles/plain-consumer.ts');
  const sheetFile = join(root, 'app/islands/shared.css');
  await writeFile(islandFile, ISLAND_SOURCE);
  await writeFile(plainFile, PLAIN_CONSUMER_SOURCE);
  await writeFile(join(root, 'app/routes/index.tsx'), ROUTE_SOURCE);
  await writeFile(sheetFile, SHEET_SOURCE);
  return { root, islandFile, plainFile, sheetFile };
}

type HotPayload = { type?: string; updates?: Array<{ type?: string; path?: string }> };

test('a sheet with a style edge AND a plain import updates both consumers', async () => {
  const fixture = await createFixture();
  const previousCwd = process.cwd();
  const previousNodeEnv = process.env.NODE_ENV;
  let server: ViteDevServer | undefined;
  try {
    process.env.NODE_ENV = 'development';
    process.chdir(fixture.root);
    server = await createServer({
      root: fixture.root,
      configFile: false,
      logLevel: 'silent',
      oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
      server: { host: '127.0.0.1', port: 0, ws: false },
      plugins: openElement({ routesDir: 'app/routes', islandsDir: 'app/islands', layout: false }),
    });
    await server.listen();
    const running = server;
    const payloads: HotPayload[] = [];
    const clientHot = running.environments.client.hot;
    const originalSend = clientHot.send.bind(clientHot);
    clientHot.send = (payload: unknown) => {
      payloads.push(payload as HotPayload);
      return originalSend(payload as never);
    };
    const address = running.httpServer?.address();
    if (address === null || address === undefined || typeof address === 'string') {
      throw new Error('the dev server did not bind');
    }

    // Prime the graph as a browsing client would: the document render walks the
    // route/island scan, the island transform REGISTERS the style edge, the
    // declared sheet adapter module loads, and the ordinary consumer imports the
    // same sheet through Vite's CSS pipeline.
    const document = await fetch(`http://127.0.0.1:${address.port}/`).then((r) => r.text());
    expect(document, 'the dev document renders').toContain('hmr-dual-page');
    const islandModule = await running.environments.client.transformRequest(fixture.islandFile);
    expect(islandModule?.code, 'the island transform registered its declared sheet').toBeTruthy();
    await running.environments.client.transformRequest(fixture.plainFile);
    await running.environments.client.transformRequest(fixture.sheetFile);
    const key = styleRequestModuleId(fixture.islandFile, './shared.css');
    const adapter = await running.environments.client.transformRequest(styleAssetGraphId(key));
    expect(adapter?.code, 'the sheet carries a registered style edge').toContain('authored-css');
    payloads.length = 0;

    // Edit the ONE sheet both channels serve, then collect the push payloads
    // the update cycle sends.
    await writeFile(fixture.sheetFile, SHEET_SOURCE.replace('rgb(11, 22, 33)', 'rgb(44, 55, 66)'));
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const updates = payloads.flatMap((payload) => payload.updates ?? []);
      if (updates.some((update) => update.path?.endsWith('/app/islands/shared.css'))) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const updates = payloads.flatMap((payload) => payload.updates ?? []);
    // The style-edge channel's adapter module is re-evaluated (its hot-accept
    // refetches the dev resource and re-fills the live sheet object)…
    expect(
      updates.some((update) => update.path?.includes('oe-style-asset')),
      `the style-edge adapter receives its module update (${updates
        .map((update) => update.path)
        .join(', ')})`,
    ).toBe(true);
    // …and the ordinary `import './shared.css'` consumer keeps Vite's normal
    // CSS HMR instead of being swallowed by the file-level short-circuit.
    expect(
      updates.some((update) => update.path?.endsWith('/app/islands/shared.css')),
      `the plain CSS import keeps its module update (${updates
        .map((update) => update.path)
        .join(', ')})`,
    ).toBe(true);
    expect(
      payloads.filter((payload) => payload.type === 'full-reload'),
      'a CSS edit never full-reloads the page',
    ).toEqual([]);
  } finally {
    await server?.close();
    process.chdir(previousCwd);
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test('live dev servers keep their authored sheets across another server’s startup and restart', async () => {
  const first = await createFixture();
  const second = await createFixture();
  const servers: ViteDevServer[] = [];
  function origin(server: ViteDevServer): string {
    const address = server.httpServer?.address();
    if (!address || typeof address === 'string') throw new Error('the dev server did not bind');
    return `http://127.0.0.1:${address.port}`;
  }

  async function start(fixture: Fixture): Promise<string> {
    const server = await createServer({
      root: fixture.root,
      configFile: false,
      logLevel: 'silent',
      oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
      server: { host: '127.0.0.1', port: 0, ws: false },
      plugins: openElement({ routesDir: 'app/routes', islandsDir: 'app/islands', layout: false }),
    });
    servers.push(server);
    await server.listen();
    return origin(server);
  }

  async function sheetUrl(origin: string): Promise<URL> {
    const document = await fetch(origin).then((response) => response.text());
    const href = document.match(/href="([^"]*authored-css[^"]*)"/)?.[1];
    if (href === undefined) throw new Error('the dev document did not declare its authored sheet');
    return new URL(href, origin);
  }

  try {
    await writeFile(second.sheetFile, SHEET_SOURCE.replace('11, 22, 33', '44, 55, 66'));
    const firstOrigin = await start(first);
    const firstUrl = await sheetUrl(firstOrigin);
    expect(await fetch(firstUrl).then((response) => response.text())).toContain('11, 22, 33');

    // A failed scan in another context cannot revoke the first live sheet.
    await writeFile(second.islandFile, ISLAND_SOURCE.replace('./shared.css', 'invalid.css'));
    await expect(start(second)).rejects.toThrow('must be a relative specifier');
    expect(await fetch(firstUrl).then((response) => response.text())).toContain('11, 22, 33');

    await writeFile(second.islandFile, ISLAND_SOURCE);
    const secondOrigin = await start(second);
    const secondUrl = await sheetUrl(secondOrigin);
    expect(await fetch(secondUrl).then((response) => response.text())).toContain('44, 55, 66');
    expect((await fetch(new URL(firstUrl.pathname, secondOrigin))).status).toBe(404);
    const firstWhileSecondRuns = await fetch(firstUrl);
    expect(firstWhileSecondRuns.status).toBe(200);
    expect(await firstWhileSecondRuns.text()).toContain('11, 22, 33');

    const replacementSheet = second.sheetFile.replace('shared.css', 'replacement.css');
    await writeFile(replacementSheet, SHEET_SOURCE.replace('11, 22, 33', '77, 88, 99'));
    await writeFile(second.islandFile, ISLAND_SOURCE.replace('./shared.css', './replacement.css'));
    const restarted = servers[1]!;
    await restarted.restart();
    const restartedOrigin = origin(restarted);
    const replacementUrl = await sheetUrl(restartedOrigin);
    expect(await fetch(replacementUrl).then((response) => response.text())).toContain('77, 88, 99');
    expect((await fetch(new URL(secondUrl.pathname, restartedOrigin))).status).toBe(404);
    expect(await fetch(firstUrl).then((response) => response.text())).toContain('11, 22, 33');

    await servers[0]?.close();
    expect(await fetch(replacementUrl).then((response) => response.text())).toContain('77, 88, 99');
  } finally {
    await Promise.all(servers.map((server) => server.close()));
    await Promise.all(
      [first, second].map((fixture) => rm(fixture.root, { recursive: true, force: true })),
    );
  }
});

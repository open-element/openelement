/**
 * Gate for the default thin-WinterCG / internal-Hono HTTP path.
 *
 * Builds a real app through `httpApp` (actual Vite build), then serves the
 * built `dist/server/index.js` entry through the same `createFetchHandler` +
 * Node HTTP adapter that `oe start` installs. The default export is
 * `toFetchHandler(app)` around a Hono app; its page is mounted with
 * `toHonoHandler(createPageHandler(...))`. Also covers the two alternate
 * defaults: a direct Hono app export and a plain WinterCG fetch handler.
 */
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { expect, it } from 'vitest';
import { build } from 'vite';
import { httpApp } from '../src/vite/http.ts';
import { createFetchHandler, importRequestTimeServer } from '../src/vite/internal/static-serve.ts';
import { serveFetch } from '../src/internal/node-http.ts';

const FIXTURE = join(import.meta.dirname, 'fixtures/http-default');
const ROUTER = join(import.meta.dirname, '..');

async function copyFixture(): Promise<{ root: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'oe-http-default-'));
  const root = join(dir, 'app');
  try {
    await cp(FIXTURE, root, { recursive: true });
    // Resolve the Router and its Hono dependency like an installed app.
    await mkdir(join(root, 'node_modules/@openelement'), { recursive: true });
    await symlink(
      await realpath(join(ROUTER, 'node_modules/hono')),
      join(root, 'node_modules/hono'),
      'dir',
    );
    await symlink(await realpath(ROUTER), join(root, 'node_modules/@openelement/router'), 'dir');
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
  return { root, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

async function buildEntry(root: string, server: string, outDir = 'dist') {
  await build({
    root,
    configFile: false,
    logLevel: 'silent',
    build: { outDir },
    plugins: [httpApp({ server })],
  });
  const distDir = join(root, outDir);
  const serverMod = await importRequestTimeServer(join(distDir, 'server/index.js'));
  return { distDir, serverMod };
}

async function serveEntry(
  root: string,
  serverFile: string,
  env: Record<string, string>,
  outDir = 'dist',
) {
  const { distDir, serverMod } = await buildEntry(root, serverFile, outDir);
  const handler = createFetchHandler({ distDir, serverMod, env });
  const server = serveFetch({ hostname: '127.0.0.1', port: 0, handler });
  await once(server, 'listening');
  const address = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

it('serves the default toFetchHandler(Hono) app with a toHonoHandler page, middleware, POST and 404', async () => {
  const { root, cleanup } = await copyFixture();
  let server: Awaited<ReturnType<typeof serveEntry>> | undefined;
  try {
    server = await serveEntry(root, 'server.js', { MARKER: 'e2e-env' });

    // Page HTML from toHonoHandler(createPageHandler(...)); the loader reads
    // searchParams from the route context derived by the adapter, and the
    // Hono middleware header survives the thin toFetchHandler boundary.
    const page = await fetch(new URL('/quote?quantity=2', server.origin));
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toMatch(/^text\/html/);
    expect(page.headers.get('x-quote-middleware')).toBe('thin');
    const html = await page.text();
    expect(html).toContain('<title>Notebook quote</title>');
    expect(html).toContain('<h1>Quote 2</h1>');

    // The thin handler forwards the host env into Hono's c.env.
    const env = await fetch(new URL('/env', server.origin));
    expect(await env.json()).toEqual({ marker: 'e2e-env' });

    // A Hono POST route inside the same app: invalid form -> 422, valid -> 303.
    const invalid = await fetch(new URL('/quote', server.origin), {
      method: 'POST',
      body: new URLSearchParams({ quantity: '9' }),
    });
    expect(invalid.status).toBe(422);
    expect(invalid.headers.get('x-quote-middleware')).toBe('thin');
    expect(await invalid.text()).toBe('Check quantity');

    const redirect = await fetch(new URL('/quote', server.origin), {
      method: 'POST',
      body: new URLSearchParams({ quantity: '3' }),
      redirect: 'manual',
    });
    expect(redirect.status).toBe(303);
    expect(redirect.headers.get('location')).toBe('/quote?quantity=3');
    expect(redirect.headers.get('x-quote-middleware')).toBe('thin');

    // Hono notFound through the default thin handler.
    const missing = await fetch(new URL('/missing', server.origin));
    expect(missing.status).toBe(404);
    expect(missing.headers.get('x-quote-middleware')).toBe('thin');
    expect(await missing.text()).toBe('Quote not found');
  } finally {
    await server?.close();
    await cleanup();
  }
});

it('accepts a direct Hono app export and a plain WinterCG fetch handler as alternate defaults', async () => {
  const { root, cleanup } = await copyFixture();
  let server: Awaited<ReturnType<typeof serveEntry>> | undefined;
  try {
    // Escape hatch: the default export is the Hono app itself (.fetch).
    server = await serveEntry(root, 'direct-hono.js', {}, 'dist-direct');
    const direct = await fetch(new URL('/quote?quantity=4', server.origin));
    expect(direct.status).toBe(200);
    expect(direct.headers.get('x-quote-middleware')).toBe('thin');
    expect(await direct.text()).toContain('<h1>Quote 4</h1>');
    await server.close();
    server = undefined;

    // Plain (request, env, platform) fetch handler: no Hono, no adapter.
    server = await serveEntry(root, 'plain.js', { MARKER: 'plain-env' }, 'dist-plain');
    const plain = await fetch(new URL('/plain', server.origin));
    expect(plain.status).toBe(200);
    expect(plain.headers.get('content-type')).toMatch(/^application\/json/);
    expect(await plain.json()).toEqual({ plain: true, method: 'GET', marker: 'plain-env' });
    const missing = await fetch(new URL('/missing', server.origin));
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe('Plain not found');
  } finally {
    await server?.close();
    await cleanup();
  }
});

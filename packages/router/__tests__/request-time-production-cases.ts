/** HTTP contracts through `oe start` on the route-ownership fixture's sealed build. */

import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import {
  BROWSER_ENTRY_GRAPH_ARTIFACT_FILE,
  evaluateBrowserEntryGraphArtifact,
} from '../src/vite/internal/browser-entry-graph-artifact.ts';
import { formBody, sameOriginFetch } from './request-time-parity-cases.ts';
import type { ServerHandle } from './request-time-parity-testlib.ts';

export const PROOF_TOKEN = 'fixture-node-token';
const CSP_HEADER = 'content-security-policy';

function expectIslandEntry(html: string, nonce?: string) {
  const scripts = html.match(/<script\b[^>]*>/gi) ?? [];
  expect(scripts).toHaveLength(1);
  const [entry] = scripts;
  expect(entry).toContain(' type="module"');
  expect(entry).toMatch(/ src="\/client\/islands\/client-[\w-]{8}\.js"/);
  expect(entry).toContain(' data-oe-islands="*"');
  if (nonce) expect(entry).toContain(` nonce="${nonce}"`);
  expect(html).toContain(`${entry}</script>`);
}

async function readNonce(response: Response) {
  expect(response.status).toBe(200);
  const csp = response.headers.get(CSP_HEADER) ?? '';
  const nonce = /script-src 'nonce-([A-Za-z0-9+/=_-]+)'/.exec(csp)?.[1];
  expect(nonce, csp).toBeTruthy();

  const html = await response.text();
  expectIslandEntry(html, nonce);
  return nonce;
}

function submitForm(base: string, message: string, headers?: Record<string, string>) {
  return (headers === undefined ? sameOriginFetch : fetch)(
    `${base}/form`,
    formBody({ message }, headers),
  );
}

async function expectRedirect(response: Response, message: string) {
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe(`/form?echoed=${message}`);
  await response.body?.cancel();
}

export function registerProductionRequestTimeCases(
  root: () => string,
  origin: () => string,
  startWithoutCsrf: () => Promise<ServerHandle>,
) {
  const get = (path: string) => fetch(`${origin()}${path}`, { redirect: 'manual' });
  const head = (path: string) =>
    fetch(`${origin()}${path}`, { method: 'HEAD', redirect: 'manual' });
  const crossSiteOrigin = 'https://evil.example';
  const crossSite = { origin: crossSiteOrigin, 'sec-fetch-site': 'cross-site' };

  test('cross-site POST is rejected with 403 on both channels (#811)', async () => {
    const html = await submitForm(origin(), 'csrf-probe', { origin: crossSiteOrigin });
    expect(html.status).toBe(403);
    expect(html.headers.get('content-type')).toContain('text/plain');
    expect(await html.text()).toBe('Forbidden');

    const json = await submitForm(origin(), 'csrf-probe', {
      'x-openelement-action': 'true',
      'sec-fetch-site': 'cross-site',
    });
    expect(json.status).toBe(403);
    expect(json.headers.get('content-type')).toContain('application/problem+json');
    expect(await json.json()).toMatchObject({
      type: 'about:blank',
      title: 'Forbidden',
      status: 403,
      detail: 'Cross-site form submission rejected',
    });
  });

  test('same-origin POST passes and a write without origin is rejected', async () => {
    const sameOrigin = await submitForm(origin(), 'same-origin-ok', {
      origin: origin(),
      'sec-fetch-site': 'same-origin',
    });
    await expectRedirect(sameOrigin, 'same-origin-ok');

    const noOrigin = await submitForm(origin(), 'no-origin', {});
    expect(noOrigin.status).toBe(403);
    expect(await noOrigin.text()).toBe('Forbidden');
  });

  test('OPEN_ELEMENT_DISABLE_CSRF=1 opts the floor out', async () => {
    const denied = await submitForm(origin(), 'opt-out-ok', crossSite);
    expect(denied.status).toBe(403);
    expect(await denied.text()).toBe('Forbidden');

    const server = await startWithoutCsrf();
    try {
      await expectRedirect(await submitForm(server.base, 'opt-out-ok', crossSite), 'opt-out-ok');
    } finally {
      await server.close();
    }
  }, 20_000);

  test('Origin null is rejected even with same-origin fetch metadata', async () => {
    const response = await submitForm(origin(), 'opaque-origin', {
      origin: 'null',
      'sec-fetch-site': 'same-origin',
    });
    expect(response.status).toBe(403);
    expect(await response.text()).toBe('Forbidden');
  });

  test('Sec-Fetch-Site same-site without a usable Origin is rejected (#921)', async () => {
    const headersByOrigin: Record<string, string>[] = [
      { 'sec-fetch-site': 'same-site' },
      { origin: 'null', 'sec-fetch-site': 'same-site' },
    ];
    for (const headers of headersByOrigin) {
      const response = await submitForm(origin(), 'forged', headers);
      expect(response.status).toBe(403);
      expect(await response.text()).toBe('Forbidden');
    }
  });

  test('loopback hostname aliases require explicit authorization', async () => {
    const alias = new URL(origin());
    alias.hostname = 'localhost';
    const response = await submitForm(origin(), 'alias', {
      origin: alias.origin,
      'sec-fetch-site': 'same-origin',
    });
    expect(response.status).toBe(403);
    expect(await response.text()).toBe('Forbidden');
  });

  test('refuses the build private artifacts and keeps the site serving', async () => {
    for (const file of ['index.js', 'entry.js']) {
      expect((await stat(join(root(), 'dist/server', file))).isFile()).toBe(true);
    }
    for (const path of [
      '/server/index.js',
      '/%73erver/index.js',
      '/server/entry.js',
      '/Server/index.js',
      '/server/',
    ]) {
      const response = await get(path);
      expect(response.status, `GET ${path}`).toBe(404);
      expect(await response.text(), `GET ${path}`).toBe('Not Found');
    }
    const privateHead = await head('/server/index.js');
    expect(privateHead.status).toBe(404);
    expect(await privateHead.text()).toBe('');

    const home = await get('/');
    expect(home.status).toBe(200);
    expect(await home.text()).toContain('id="home-marker"');
    const dynamic = await get('/panel-dynamic?id=7');
    expect(dynamic.status).toBe(200);
    expect(await dynamic.text()).toContain('id=7');
  });

  test('serves the declared public snapshot and keeps build metadata private', async () => {
    const dist = join(root(), 'dist');
    expect(await readFile(join(dist, 'fixture-build-note.txt'), 'utf8')).toContain(
      'fixture build workspace marker',
    );
    expect((await stat(join(dist, 'publish-manifest.json'))).isFile()).toBe(true);

    const asset = await get('/publish-proof.txt');
    expect(asset.status).toBe(200);
    expect(await asset.text()).toContain('request-time fixture public marker');
    for (const name of ['fixture-build-note.txt', 'publish-manifest.json']) {
      const response = await get('/' + name);
      expect(response.status, `GET /${name}`).toBe(404);
      await response.body?.cancel();
      expect((await head('/' + name)).status, `HEAD /${name}`).toBe(404);
    }
  });

  test('serves both settled values without sending server modules to the browser', async () => {
    for (const dir of ['dist', 'dist-public']) {
      for (const path of ['awaited/index.html', 'awaited.html']) {
        await expect(stat(join(root(), dir, path))).rejects.toMatchObject({ code: 'ENOENT' });
      }
    }

    const response = await get('/awaited');
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('<p id="awaited-marker">awaited-settled-value</p>');
    expect(html).toContain('<p id="awaited-prop-marker">awaited-prop-settled-value</p>');
    expect(html).not.toContain('[object Promise]');

    const browserGraph = await readFile(
      join(root(), 'dist/client', BROWSER_ENTRY_GRAPH_ARTIFACT_FILE),
      'utf8',
    );
    const artifact = JSON.parse(browserGraph);
    expect(artifact).toMatchObject({ kind: 'open-browser-entry-graph', status: 'complete' });
    expect(evaluateBrowserEntryGraphArtifact(artifact).verdict).not.toBe('UNPROVEN');
    expect(browserGraph).not.toContain('app/routes/awaited.tsx');
    expect(browserGraph).not.toContain('app/components/awaited-value.tsx');
  });

  test('authorization uses the server binding and cannot personalize another request', async () => {
    const [authorized, anonymous] = await Promise.all([
      fetch(`${origin()}/set-header`, { headers: { authorization: `Bearer ${PROOF_TOKEN}` } }),
      get('/set-header'),
    ]);
    for (const [response, identity] of [
      [authorized, 'bearer'],
      [anonymous, 'anonymous'],
    ] as const) {
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private, no-cache');
      expect(response.headers.has('set-cookie')).toBe(false);
      const html = await response.text();
      expect(html.replaceAll(/<!--oe:\/?t:\d+-->/g, '')).toContain(
        `<p id="identity">${identity}</p>`,
      );
      expect(html).not.toContain(PROOF_TOKEN);
    }
  });

  test('every framework-generated script carries the request nonce from the CSP header', async () => {
    await readNonce(await get('/live?x=csp'));
  });

  test('sequential and concurrent requests get distinct, self-consistent nonces', async () => {
    const read = async (id: string) => readNonce(await get(`/live?x=${id}`));
    const first = await read('seq-a');
    const second = await read('seq-b');
    const batch = await Promise.all(['c1', 'c2', 'c3', 'c4'].map(read));
    const nonces = new Set([first, second, ...batch]);
    expect(nonces.size).toBe(2 + batch.length);
  });

  test('the sealed static page has scripts and policy-only CSP without a nonce', async () => {
    const response = await get('/');
    expect(response.status).toBe(200);
    expect(response.headers.has(CSP_HEADER)).toBe(false);
    const html = await response.text();
    expect(html).toBe(await readFile(join(root(), 'dist-public/index.html'), 'utf8'));
    expect(html).toContain('id="home-marker"');
    expectIslandEntry(html);
    expect(html).not.toContain('nonce=');
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).toContain('script-src');
  });
}

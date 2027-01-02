/**
 * E2E: the clean-slate style/island delivery contract at a NON-ROOT base.
 *
 * The fixture builds the `app/base-path` tree under `base: '/sub/'`. Over real
 * HTTP this suite exercises:
 *
 *   1. SSG documents declare base-prefixed document stylesheets in their
 *      original head (light-root Vite assets, the public page sheet, the
 *      view-transition sheet), while shadow-root sheets are declared as marked
 *      `<link data-oe-static-styles>` links inside their own DSD templates;
 *   2. every declared resource answers 200 `text/css` under `/sub`, hashed
 *      client assets carry the publish-manifest immutable cache header, and
 *      public/HTML resources revalidate;
 *   3. no framework inline stylesheet node exists;
 *   4. with JavaScript disabled every configured engine renders the styled
 *      content and DSD shadow tree at the base path;
 *   5. each route's external island loader carries only its route-local JSON
 *      registry, loads only those island chunks, and nested islands upgrade;
 *   6. the opaque native module (`.ts` custom element + Vite CSS) and trusted
 *      author markup work through the clean-slate runtime.
 *
 * Run: pnpm --dir tests/fixtures/router-static-only run build:base-path
 *      pnpm --dir tests/fixtures/router-static-only run e2e:browsers
 */

import './setup-env.ts';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { islandEntry, islandPattern, islandTags, islandUrl, loaderUrl } from './browser-graph.ts';

const DIST = new URL('../dist-public/', import.meta.url);
const CLIENT_ASSETS_DIR = new URL('client/assets/', DIST);
const BASE = '/sub';

/** Every emitted client stylesheet, keyed by its base-prefixed public href. */
function emittedStyleAssets(): Map<string, string> {
  const assets = new Map<string, string>();
  for (const name of readdirSync(CLIENT_ASSETS_DIR)) {
    if (!name.endsWith('.css')) continue;
    assets.set(
      `${BASE}/client/assets/${name}`,
      readFileSync(new URL(name, CLIENT_ASSETS_DIR), 'utf8'),
    );
  }
  return assets;
}

const assets = emittedStyleAssets();

/** The marked stylesheet links of a document's head, in order. */
function headStyleLinks(html: string): string[] {
  const headClose = html.indexOf('</head>');
  expect(headClose, 'the response carries a head').toBeGreaterThan(-1);
  const head = html.slice(0, headClose);
  return [...head.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((match) => match[1]!);
}

/** The clean-slate route island manifest for an absolute route path. */
function routeManifest(routePath: string): {
  route: string;
  islands: Array<{ tagName: string; chunkUrl: string; strategy: string }>;
} {
  const hash = createHash('sha256').update(routePath).digest('hex');
  return JSON.parse(readFileSync(new URL(`island-manifests/page-${hash}.json`, DIST), 'utf8')) as {
    route: string;
    islands: Array<{ tagName: string; chunkUrl: string; strategy: string }>;
  };
}

test('the SSG pages declare base-prefixed head sheets, DSD shadow links, and route manifests', async ({
  request,
}) => {
  const response = await request.get(`${BASE}/`);
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toBe('no-cache');
  const html = await response.text();
  expect(html).toContain('<base href="/sub/">');

  // View-transition stylesheet: clean-slate path under the configured base.
  const transition = html.match(
    /<link rel="stylesheet" href="(\/sub\/client\/assets\/oe-view-transition\.css)">/,
  );
  expect(transition).not.toBeNull();
  const transitionSheet = await request.get(transition![1]!);
  expect(transitionSheet.status()).toBe(200);
  expect(transitionSheet.headers()['content-type']).toContain('text/css');
  expect(transitionSheet.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
  expect(await transitionSheet.text()).toContain('@view-transition { navigation: auto; }');

  const links = headStyleLinks(html);
  expect(links).toContain('/sub/assets/subpage-home.css');
  expect(links.some((href) => /^\/sub\/client\/assets\/subpage-note-.*\.css$/.test(href))).toBe(
    true,
  );
  for (const href of links) {
    expect(href, 'every declared resource carries the configured base').toMatch(/^\/sub\//);
    const asset = await request.get(href);
    expect(asset.status(), `${href} resolves`).toBe(200);
    expect(asset.headers()['content-type'] ?? '').toContain('text/css');
    if (href.startsWith('/sub/client/assets/')) {
      expect(assets.has(href), `${href} is an emitted build asset`).toBe(true);
      expect(asset.headers()['cache-control']).toContain('immutable');
    } else {
      expect(asset.headers()['cache-control']).toBe('no-cache');
    }
  }
  expect(await (await request.get('/sub/assets/subpage-home.css')).text()).toContain(
    '.subpage-document',
  );

  // The head declares only ordinary document links; marked links live in DSD templates.
  const head = html.slice(0, html.indexOf('</head>'));
  expect(head.includes('data-oe-static-styles')).toBe(false);
  expect(/<style[^>]*data-oe-static-styles/.test(html)).toBe(false);
  expect(html).toMatch(
    /<subpage-card[^>]*>[\s\S]*?<template shadowrootmode="open">\s*<link rel="stylesheet" href="\/sub\/client\/assets\/oe-subpage-card\.css" data-oe-static-styles>/,
  );
  const shadowSheet = await request.get('/sub/client/assets/oe-subpage-card.css');
  expect(shadowSheet.status()).toBe(200);
  expect(shadowSheet.headers()['content-type']).toContain('text/css');
  expect(shadowSheet.headers()['cache-control']).toContain('immutable');
  expect(await shadowSheet.text()).toContain('.subpage-card');

  // The route island manifest records the base-prefixed chunks and strategies.
  const manifest = routeManifest('/');
  expect(manifest.route).toBe('/');
  expect(manifest.islands).toEqual([
    { tagName: 'subpage-card', chunkUrl: islandUrl('subpage-card'), strategy: 'load' },
    { tagName: 'subpage-note', chunkUrl: islandUrl('subpage-note'), strategy: 'load' },
  ]);
});

test.describe('with JavaScript disabled', () => {
  test.use({ javaScriptEnabled: false });

  test('the base-path pages are styled by their declared links alone', async ({ page }) => {
    await page.goto(`${BASE}/`);
    await page.waitForLoadState('load');

    const home = await page.evaluate(() => {
      const note = document.querySelector('subpage-note .subpage-note');
      const document_ = document.querySelector('.subpage-document');
      const card = document
        .querySelector('subpage-card')
        ?.shadowRoot?.querySelector('.subpage-card');
      return {
        note: note ? getComputedStyle(note).color : 'missing',
        document: document_ ? getComputedStyle(document_).color : 'missing',
        card: card ? getComputedStyle(card).color : 'missing',
      };
    });
    expect(home.note, 'the nested light component is styled with no JS').toEqual(
      'rgb(10, 120, 40)',
    );
    expect(home.document, 'the public page sheet styles document content').toEqual(
      'rgb(20, 40, 60)',
    );
    expect(home.card, 'the DSD shadow sheet styles the shadow tree with no JS').toEqual(
      'rgb(120, 40, 10)',
    );
  });
});

const bootstrap = 'script[type="module"][src][data-oe-islands]';

test('one external bootstrap selects route-local tags and loads route-local island chunks', async ({
  page,
  request,
}) => {
  const requestedScripts = new Set<string>();
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.endsWith('.js')) requestedScripts.add(pathname);
  });

  let unblock!: () => void;
  const blocked = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  let reached!: () => void;
  const requested = new Promise<void>((resolve) => {
    reached = resolve;
  });
  await page.route(islandPattern('subpage-card'), async (route) => {
    reached();
    await blocked;
    await route.continue();
  });

  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  try {
    await expect(page.locator('script:not([src])')).toHaveCount(0);
    const script = page.locator(bootstrap);
    await expect(script).toHaveCount(1);
    await expect(script).toHaveAttribute('src', loaderUrl());
    const registry = (await script.evaluate((element) =>
      JSON.parse(element.getAttribute('data-oe-islands') ?? '{}'),
    )) as Record<string, string>;
    expect(registry).toEqual({
      'subpage-card': islandUrl('subpage-card'),
      'subpage-note': islandUrl('subpage-note'),
    });

    const other = await request.get(`${BASE}/other`);
    const otherHtml = await other.text();
    const otherRegistry = JSON.parse(
      /data-oe-islands="([^"]+)"/.exec(otherHtml)![1]!.replaceAll('&quot;', '"'),
    ) as Record<string, string>;
    expect(otherRegistry).toEqual({ 'subpage-other': islandUrl('subpage-other') });
    expect(otherHtml).toContain(`src="${loaderUrl()}"`);

    await requested;
    expect(await page.evaluate(() => customElements.get('subpage-card'))).toBeUndefined();
    // The SSR shadow markup is present and readable while the chunk is held.
    await expect(page.getByText('carded')).toBeVisible();
  } finally {
    unblock();
  }

  await page.waitForFunction(() => customElements.get('subpage-card') !== undefined);
  await page.getByRole('button', { name: 'Show generated child' }).click();
  const nested = page.getByRole('button', { name: 'Nested 0' });
  await expect(nested).toBeVisible();
  await nested.click();
  await expect(page.getByRole('button', { name: 'Nested 1' })).toBeVisible();

  // Route-local registry: no unrelated island entry chunk was requested.
  for (const tag of islandTags()) {
    if (tag === 'subpage-card' || tag === 'subpage-note') continue;
    expect(
      requestedScripts.has(islandUrl(tag)),
      `unrelated island chunk ${tag} must not be requested on /`,
    ).toBe(false);
  }
});

test('an opaque native module can append an island in its open root and receives Vite CSS', async ({
  page,
}) => {
  await page.goto(`${BASE}/native`);
  await page.waitForFunction(() => customElements.get('subpage-native') !== undefined);
  await page.waitForFunction(() => customElements.get('subpage-late') !== undefined);

  const nativeEntry = islandEntry('native-loader');
  const nativeSheet = `${BASE}/client/${nativeEntry.css![0]!}`;
  const html = readFileSync(new URL('native/index.html', DIST), 'utf8');
  expect(html).toContain(`href="${nativeSheet}"`);
  expect(await (await page.request.get(nativeSheet)).text()).toContain('border-top:6px solid');

  expect(islandTags()).toEqual(
    [
      'gen-light-probe',
      'light-probe-card',
      'light-probe-page-style',
      'light-probe-runtime-carrier',
      'native-loader',
      'open-light-probe',
      'probe-shadow-card',
      'semantics-probe',
      'subpage-card',
      'subpage-late',
      'subpage-note',
      'subpage-other',
      'subpage-styled',
      'trusted-link-bootstrap',
    ].sort(),
  );

  await expect(page.locator('subpage-native')).toHaveCSS('border-top-width', '6px');
  const child = page.locator('subpage-native').getByRole('button', { name: 'Nested 0' });
  await expect(child).toBeVisible();
  await child.click();
  await expect(page.getByRole('button', { name: 'Nested 1' })).toBeVisible();
});

test('a failed activation remains inert and a fresh navigation can load it', async ({ page }) => {
  let failures = 0;
  await page.route(islandPattern('subpage-card'), async (route) => {
    failures++;
    await route.abort();
  });
  const logged = page.waitForEvent('console', {
    predicate: (event) =>
      event.type() === 'error' &&
      event.text().includes('[openElement] failed to load island <subpage-card>'),
  });
  await page.goto(`${BASE}/`);
  await logged;
  expect(await page.evaluate(() => customElements.get('subpage-card'))).toBeUndefined();
  expect(await page.getByText('carded').isVisible()).toBe(true);
  expect(failures).toEqual(1);
  await page.unroute(islandPattern('subpage-card'));
  await page.reload();
  await page.waitForFunction(() => !!customElements.get('subpage-card'));
  await page.getByRole('button', { name: 'Show generated child' }).click();
  await expect(page.getByRole('button', { name: 'Nested 0' })).toBeVisible();
});

test('a generated activation uses its island chunk, route manifest, and Vite CSS', async ({
  page,
}) => {
  const entry = islandEntry('subpage-styled');
  const cssHref = `${BASE}/client/${entry.css![0]!}`;
  const html = readFileSync(new URL('styled-activation/index.html', DIST), 'utf8');
  expect(html).toContain(`href="${cssHref}"`);
  const registry = JSON.parse(
    /data-oe-islands="([^"]+)"/.exec(html)![1]!.replaceAll('&quot;', '"'),
  ) as Record<string, string>;
  expect(registry).toEqual({ 'subpage-styled': islandUrl('subpage-styled') });
  expect(routeManifest('/styled-activation').islands).toEqual([
    {
      tagName: 'subpage-styled',
      chunkUrl: islandUrl('subpage-styled'),
      strategy: 'load',
    },
  ]);

  const requestedScripts = new Set<string>();
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.endsWith('.js')) requestedScripts.add(pathname);
  });
  await page.goto(`${BASE}/styled-activation`);
  await expect(page.getByRole('button', { name: 'Styled island' })).toBeVisible();
  await page.waitForFunction(() => !!customElements.get('subpage-styled'));
  expect(requestedScripts.has(islandUrl('subpage-styled'))).toBe(true);
  await expect(page.locator('subpage-styled')).toHaveCSS('border-bottom-width', '7px');
});

test('trusted author markup can add the first island through a navigation URL', async ({
  page,
}) => {
  await page.goto(`${BASE}/trusted-link`);
  await expect(page.locator('subpage-other')).toHaveCount(0);
  await expect(page.locator(bootstrap)).toHaveCount(1);
  await page.waitForFunction(() => customElements.get('subpage-other') !== undefined);
  await page.getByRole('link', { name: 'Show the first island' }).click();
  const button = page.getByRole('button', { name: 'Other 0' });
  await expect(button).toBeVisible();
  await button.click();
  await expect(page.getByRole('button', { name: 'Other 1' })).toBeVisible();
});

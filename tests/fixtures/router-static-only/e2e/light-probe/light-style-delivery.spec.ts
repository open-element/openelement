/**
 * E2E: light-root CSS delivery in the clean-slate runtime.
 *
 * The fixture page composes light-root islands (`open-light-probe`,
 * `light-probe-card`, `gen-light-probe`), shadow-root islands
 * (`probe-shadow-card`, `semantics-probe`) and a server-only document style
 * carrier (`light-probe-page-style`).
 *
 * Clean-slate delivery rules pinned here on real browsers (Chromium, Firefox,
 * WebKit):
 *
 *   1. a live light component's imported CSS is processed by Vite into a
 *      content-addressed stylesheet declared as an ordinary `<link
 *      rel="stylesheet">` in the document head;
 *   2. a live shadow component's CSS is copied verbatim to
 *      `client/assets/oe-<tag>.css` and declared as a marked `<link
 *      data-oe-static-styles>` inside its DSD template;
 *   3. no runtime style node is created, no `adoptedStyleSheets` copy is
 *      fabricated, and a reconnect never resurrects a removed link;
 *   4. computed styles are delivered with no client JavaScript;
 *   5. document-head CSS does not cross a shadow boundary (the nested light
 *      card inside `probe-shadow-card` is therefore not styled by the head
 *      light sheet), while the shadow template's own sheet styles its tree;
 *   6. content-addressed client CSS requests are served under the base path
 *      with the immutable cache contract from the publish manifest.
 *
 * Run: pnpm --dir tests/fixtures/router-static-only run build:base-path
 *      pnpm --dir tests/fixtures/router-static-only run e2e:browsers
 */

import '../setup-env.ts';
import { readFileSync, readdirSync } from 'node:fs';
import { strict as assert } from 'node:assert/strict';
import { expect, test } from '@playwright/test';

const PROBE_TAG = 'open-light-probe';
const CARD_TAG = 'light-probe-card';
const PAGE_SELECTOR = 'main.light-probe-page';
const GEN_TAG = 'gen-light-probe';
const SHADOW_TAG = 'probe-shadow-card';
const SEMANTICS_TAG = 'semantics-probe';

/** `.probe-shared` in each explicitly selected scope. */
const PROBE_COLOR = 'rgb(200, 0, 0)';
const CARD_COLOR = 'rgb(0, 128, 0)';
const DOCUMENT_COLOR = 'rgb(64, 64, 64)';
/** `.probe-count`, declared by the probe island only. */
const PROBE_COUNT_COLOR = 'rgb(0, 0, 200)';
/** `.gen-probe-child`, declared by the generated light-root island only. */
const GEN_CHILD_COLOR = 'rgb(9, 9, 9)';
const BASE = '/sub';

const DIST = new URL('../../dist-public/', import.meta.url);
const CLIENT_ASSETS_DIR = new URL('client/assets/', DIST);
const RETIRED_SINK_MARKER = 'data-open-element-compiled-style';

function readDist(relative: string): string {
  return readFileSync(new URL(relative, DIST), 'utf8');
}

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

function assetCarrying(assets: Map<string, string>, needle: string): { href: string; css: string } {
  for (const [href, css] of assets) {
    if (css.includes(needle)) return { href, css };
  }
  throw new Error(`no emitted stylesheet carries ${JSON.stringify(needle)}`);
}

function assetNamed(assets: Map<string, string>, name: string): { href: string; css: string } {
  const href = `${BASE}/client/assets/${name}`;
  const css = assets.get(href);
  if (css === undefined) throw new Error(`no emitted stylesheet ${href}`);
  return { href, css };
}

const assets = emittedStyleAssets();
const probeAsset = assetCarrying(assets, '.light-probe .probe-shared');
const cardAsset = assetCarrying(assets, '.card-shell.probe-shared');
const genAsset = assetCarrying(assets, '.gen-probe-child');
const pageAsset = assetCarrying(assets, '@property --probe-doc-ratio');
const shadowProbeAsset = assetNamed(assets, 'oe-probe-shadow-card.css');
const semanticsAsset = assetNamed(assets, 'oe-semantics-probe.css');

/** Read one computed style value of the first match inside `host`. */
function computedStyle(
  page: import('@playwright/test').Page,
  host: string,
  selector: string,
  property: string,
): Promise<string> {
  return page.evaluate(
    ([hostTag, inner, prop]) => {
      const scope = document.querySelector(hostTag);
      const element = scope?.querySelector(inner);
      if (!element) throw new Error(`missing ${hostTag} ${inner}`);
      return getComputedStyle(element).getPropertyValue(prop);
    },
    [host, selector, property] as const,
  );
}

/** The `color` of the first match inside `host`. */
function computedColor(
  page: import('@playwright/test').Page,
  host: string,
  selector: string,
): Promise<string> {
  return computedStyle(page, host, selector, 'color');
}

test('the build emits Vite light assets in the head and raw shadow sheets in DSD templates', () => {
  const html = readDist('light-probe/index.html');
  const head = html.slice(0, html.indexOf('</head>'));

  for (const asset of [probeAsset, cardAsset, genAsset, pageAsset]) {
    assert.equal(
      head.split(`href="${asset.href}"`).length - 1,
      1,
      `${asset.href} must be declared exactly once in the document head`,
    );
    assert.equal(
      asset.css.includes('@scope ('),
      false,
      `${asset.href} is a clean-slate light sheet (never @scope-wrapped)`,
    );
  }

  // Shadow component sheets are raw copies declared inside their DSD templates
  // with the marked link attribute, never in the document head.
  assert.equal(shadowProbeAsset.css, readDist('../app/base-path/components/probe-shadow-card.css'));
  assert.equal(semanticsAsset.css, readDist('../app/base-path/components/semantics-probe.css'));
  assert.equal(head.includes('data-oe-static-styles'), false);
  assert.match(
    html,
    /<probe-shadow-card[^>]*>[\s\S]*?<template shadowrootmode="open">\s*<link rel="stylesheet" href="\/sub\/client\/assets\/oe-probe-shadow-card\.css" data-oe-static-styles>/,
  );
  assert.match(
    html,
    /<semantics-probe[^>]*>[\s\S]*?<template shadowrootmode="open">\s*<link rel="stylesheet" href="\/sub\/client\/assets\/oe-semantics-probe\.css" data-oe-static-styles>/,
  );

  // The retired runtime sink left no trace and no framework inline style node
  // is emitted anywhere in the document.
  assert.equal(html.includes(RETIRED_SINK_MARKER), false);
  assert.equal(/<style[^>]*data-oe-static-styles/.test(html), false);
});

test('no client bundle carries runtime scoping or the retired style sink', () => {
  const bundles = readdirSync(CLIENT_ASSETS_DIR).filter((name) => name.endsWith('.js'));
  assert.ok(bundles.length > 0, 'fixture client bundles missing; build first');
  for (const name of bundles) {
    const code = readFileSync(new URL(name, CLIENT_ASSETS_DIR), 'utf8');
    assert.equal(
      code.includes(RETIRED_SINK_MARKER),
      false,
      `${name} carries the retired sink marker`,
    );
    assert.equal(code.includes('@scope ('), false, `${name} carries runtime @scope generation`);
  }
});

test('a light root inside a shadow template renders there, while head CSS stops at the boundary', async ({
  page,
}) => {
  await page.goto('light-probe');
  await page.waitForFunction((tag) => customElements.get(tag) !== undefined, CARD_TAG, {
    timeout: 30_000,
  });
  const observed = await page.evaluate(() => {
    const host = document.querySelector('probe-shadow-card');
    const shadow = host?.shadowRoot ?? null;
    const nested = shadow?.querySelector('light-probe-card.nested-light-card') ?? null;
    const inner = nested?.querySelector('.probe-shared') ?? null;
    const imported = shadow?.querySelector('.probe-shadow-imported') ?? null;
    const card = shadow?.querySelector('.shadow-card') ?? null;
    return {
      hasShadow: shadow !== null,
      hasNested: nested !== null,
      nestedCount: nested?.getAttribute('count') ?? null,
      nestedRendered: inner !== null,
      nestedColor: inner === null ? null : getComputedStyle(inner).color,
      shadowLinks:
        shadow === null
          ? 0
          : shadow.querySelectorAll('link[data-oe-static-styles][rel="stylesheet"]').length,
      importedColor: imported === null ? null : getComputedStyle(imported).color,
      borderColor: card === null ? null : getComputedStyle(card).borderColor,
    };
  });
  assert.equal(observed.hasShadow, true, 'the shadow component rendered its DSD');
  assert.equal(observed.hasNested, true, 'the nested light host is inside the shadow tree');
  assert.equal(observed.nestedCount, '3', 'the nested host keeps its authored attribute');
  assert.equal(observed.nestedRendered, true, 'the nested light island mounted its content');
  assert.equal(observed.shadowLinks, 1, 'the shadow template declares its own stylesheet link');
  // The outer shadow sheet (a raw copy loaded inside the DSD template) styles
  // the shadow tree without JS.
  assert.equal(observed.importedColor, 'rgb(120, 60, 0)');
  assert.equal(observed.borderColor, 'rgb(0, 90, 90)');
  // The document-head light sheet never crosses the shadow boundary.
  assert.notEqual(
    observed.nestedColor,
    CARD_COLOR,
    'the document-head light sheet must not style content inside a shadow tree',
  );
});

test('each light sheet styles its explicitly selected subtree', async ({ page }) => {
  await page.goto('light-probe');
  await page.waitForFunction((tag) => customElements.get(tag) !== undefined, CARD_TAG, {
    timeout: 30_000,
  });

  expect(await computedColor(page, CARD_TAG, '.probe-shared')).toBe(CARD_COLOR);
  expect(await computedColor(page, PROBE_TAG, '.probe-shared')).toBe(PROBE_COLOR);
  // The card's own sheet reaches the card (positive control), and the probe
  // island's class-only count rule never reaches it.
  expect(await computedStyle(page, CARD_TAG, '.card-mark', 'font-style')).toBe('italic');
  expect(await computedStyle(page, CARD_TAG, '.card-mark', 'color')).not.toBe(PROBE_COUNT_COLOR);
  expect(await computedColor(page, PROBE_TAG, '.probe-count')).toBe(PROBE_COUNT_COLOR);
  // The unrelated document element keeps the page sheet's color.
  expect(await computedColor(page, PAGE_SELECTOR, 'p.document-probe')).toBe(DOCUMENT_COLOR);
});

test('upgraded islands create no style node, adopt no sheet, and keep one shadow link', async ({
  page,
}) => {
  await page.goto('light-probe');
  await page.waitForFunction((tag) => customElements.get(tag) !== undefined, CARD_TAG, {
    timeout: 30_000,
  });
  await page.waitForFunction((tag) => customElements.get(tag) !== undefined, SHADOW_TAG, {
    timeout: 30_000,
  });

  expect(
    await page.evaluate(
      () => document.querySelectorAll('style[data-open-element-compiled-style]').length,
    ),
    'no runtime style node exists',
  ).toBe(0);
  expect(await page.evaluate(() => document.adoptedStyleSheets.length)).toBe(0);
  expect(
    await page.evaluate(
      (tag) =>
        document
          .querySelector(tag)
          ?.shadowRoot?.querySelectorAll('link[data-oe-static-styles][rel="stylesheet"]').length ??
        0,
      SHADOW_TAG,
    ),
    'the runtime keeps the DSD link and never injects a duplicate copy',
  ).toBe(1);
  expect(await computedColor(page, CARD_TAG, '.probe-shared')).toBe(CARD_COLOR);
});

test('every requested client sheet is served under the immutable cache contract', async ({
  page,
}) => {
  const html = readDist('light-probe/index.html');
  const declared = new Set(
    [...html.matchAll(/href="(\/sub\/client\/assets\/[^"]+\.css)"/g)].map((match) => match[1]!),
  );
  expect(declared.size, 'the page declares its emitted component sheets').toBeGreaterThan(0);

  const responses: Array<{ href: string; cacheControl: string }> = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.pathname.includes('/client/assets/') && url.pathname.endsWith('.css')) {
      responses.push({
        href: url.pathname,
        cacheControl: response.headers()['cache-control'] ?? '',
      });
    }
  });
  await page.goto('light-probe');
  await page.waitForLoadState('load');
  expect(responses.length, 'the page loads its declared sheets').toBeGreaterThan(0);
  for (const { href, cacheControl } of responses) {
    expect(declared.has(href), `${href} is declared in the document`).toBe(true);
    expect(cacheControl, `${href} must be immutable`).toContain('immutable');
    expect(cacheControl, `${href} must not require revalidation`).not.toContain('no-cache');
  }
});

test('the link is the ONLY delivery: a reconnect adopts no second copy', async ({ page }) => {
  await page.goto('light-probe');
  await page.waitForFunction((tag) => customElements.get(tag) !== undefined, CARD_TAG, {
    timeout: 30_000,
  });

  const observed = await page.evaluate((cardHref) => {
    const before = document.adoptedStyleSheets.length;
    for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
      if (link.getAttribute('href') === cardHref) link.remove();
    }
    const host = document.querySelector('light-probe-card');
    if (!host) throw new Error('card host missing');
    const parent = host.parentNode;
    if (!parent) throw new Error('card host detached');
    host.remove();
    parent.appendChild(host);
    host.remove();
    parent.appendChild(host);
    return {
      adoptedBefore: before,
      adoptedAfterReconnects: document.adoptedStyleSheets.length,
      inlineNodes: document.querySelectorAll('style[data-open-element-compiled-style]').length,
      restoredLinks: [...document.querySelectorAll('link[rel="stylesheet"]')].filter(
        (link) => link.getAttribute('href') === cardHref,
      ).length,
    };
  }, cardAsset.href);

  assert.equal(
    observed.adoptedAfterReconnects,
    observed.adoptedBefore,
    'a reconnecting light-root island adopts no sheet object — the link is the delivery',
  );
  assert.equal(observed.inlineNodes, 0, 'no inline style node is ever created');
  assert.equal(observed.restoredLinks, 0, 'a reconnect never resurrects the removed link');
});

test('the generated light-root island upgrades inside its document-linked sheet', async ({
  page,
}) => {
  await page.goto('light-probe');
  await page.waitForFunction((tag) => customElements.get(tag) !== undefined, GEN_TAG, {
    timeout: 30_000,
  });

  expect(await computedStyle(page, GEN_TAG, '.gen-probe-child', 'color')).toBe(GEN_CHILD_COLOR);
  const state = await page.evaluate(
    ([tag, href]) => {
      const host = document.querySelector(tag);
      return {
        links: [...document.querySelectorAll('link[rel="stylesheet"]')].filter(
          (link) => link.getAttribute('href') === href,
        ).length,
        adopted: document.adoptedStyleSheets.length,
        inline: document.querySelectorAll('style[data-open-element-compiled-style]').length,
        display: host === null ? null : getComputedStyle(host).display,
      };
    },
    [GEN_TAG, genAsset.href] as const,
  );
  expect(state.links).toBe(1);
  expect(state.adopted).toBe(0);
  expect(state.inline).toBe(0);
  expect(state.display).toBe('block');
});

test('an unfetchable asset is never papered over by an inline fallback', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('.css')) requests.push(request.url());
  });
  await page.route(`**${cardAsset.href}`, (route) => route.abort());

  await page.goto('light-probe');
  await page.waitForFunction((tag) => customElements.get(tag) !== undefined, CARD_TAG, {
    timeout: 30_000,
  });

  const observed = await page.evaluate((cardHref) => {
    for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
      if (link.getAttribute('href') === cardHref) link.remove();
    }
    const host = document.querySelector('light-probe-card');
    const parent = host?.parentNode;
    if (!host || !parent) throw new Error('card host missing');
    host.remove();
    parent.appendChild(host);
    return {
      adopted: document.adoptedStyleSheets.length,
      inline: document.querySelectorAll('style[data-open-element-compiled-style]').length,
      restoredLinks: [...document.querySelectorAll('link[rel="stylesheet"]')].filter(
        (link) => link.getAttribute('href') === cardHref,
      ).length,
    };
  }, cardAsset.href);

  assert.equal(observed.inline, 0, 'a broken asset is never replaced by an inline style node');
  assert.equal(
    observed.adopted,
    0,
    'no runtime-adopted copy is fabricated for a sheet the runtime does not own',
  );
  assert.equal(observed.restoredLinks, 0, 'the runtime never re-adds a broken link');
  assert.ok(requests.length > 0, `the browser still resolves link resources: ${requests.length}`);
});

test.describe('computed styles without client JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the server-declared stylesheets style the light DOM with no JS at all', async ({
    page,
  }) => {
    await page.goto('light-probe');

    expect(await computedColor(page, CARD_TAG, '.probe-shared')).toBe(CARD_COLOR);
    expect(await computedColor(page, PROBE_TAG, '.probe-shared')).toBe(PROBE_COLOR);
    expect(await computedColor(page, PAGE_SELECTOR, 'p.document-probe')).toBe(DOCUMENT_COLOR);
    expect(await computedColor(page, PROBE_TAG, '.probe-count')).toBe(PROBE_COUNT_COLOR);

    // The generated light root has no SSR content, but its host box is styled
    // by the document-head link alone: one link, no JS, no inline style.
    const generated = await page.evaluate(
      ([tag, href]) => {
        const host = document.querySelector(tag);
        return {
          links: [...document.querySelectorAll('link[rel="stylesheet"]')].filter(
            (link) => link.getAttribute('href') === href,
          ).length,
          display: host === null ? null : getComputedStyle(host).display,
          inline: document.querySelectorAll('style[data-open-element-compiled-style]').length,
        };
      },
      [GEN_TAG, genAsset.href] as const,
    );
    expect(generated.links).toBe(1);
    expect(generated.display).toBe('block');
    expect(generated.inline).toBe(0);

    // The shadow template's marked link styles its tree with no JS as well.
    const shadow = await page.evaluate(
      ([tag, semanticsTag]) => {
        const root = document.querySelector(tag)?.shadowRoot;
        const card = root?.querySelector('.shadow-card');
        const imported = root?.querySelector('.probe-shadow-imported');
        const semantics = document.querySelector(semanticsTag)?.shadowRoot;
        const nested = semantics?.querySelector('.nested-target');
        return {
          border: card ? getComputedStyle(card).borderColor : 'missing',
          imported: imported ? getComputedStyle(imported).color : 'missing',
          nested: nested ? getComputedStyle(nested).color : 'missing',
        };
      },
      [SHADOW_TAG, SEMANTICS_TAG] as const,
    );
    expect(shadow.border).toBe('rgb(0, 90, 90)');
    expect(shadow.imported).toBe('rgb(120, 60, 0)');
    expect(shadow.nested).toBe('rgb(4, 5, 6)');
  });
});

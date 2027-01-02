/**
 * E2E: component-CSS resource resolution in the clean-slate runtime.
 *
 * Light-root component sheets are processed by Vite, so their `url()`
 * references (image + `@font-face`) are rewritten to emitted, base-prefixed
 * asset URLs. Shadow-root sheets are copied verbatim to
 * `client/assets/oe-<tag>.css`, so the fixture authors those self-contained
 * with only resolved URLs (no `@import` and only base-prefixed public assets).
 *
 * This spec pins the observable consequence on three engines:
 *
 *   1. every emitted stylesheet references only resolved, served resources
 *      (no source-relative `url()` or leftover `@import`);
 *   2. the light card's `background-image` and `@font-face` load;
 *   3. the shadow card's DSD-marked sheet parses as a constructed stylesheet,
 *      applies its custom-property token and border, and its image loads;
 *   4. without client JavaScript the same resources resolve and paint.
 *
 * Run: pnpm --dir tests/fixtures/router-static-only run build:base-path
 *      pnpm --dir tests/fixtures/router-static-only run e2e:browsers
 */

import '../setup-env.ts';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { strict as assert } from 'node:assert/strict';
import { expect, test } from '@playwright/test';

const CARD_TAG = 'light-probe-card';
const SHADOW_TAG = 'probe-shadow-card';
const BASE = '/sub';

const DIST = new URL('../../dist-public/', import.meta.url);
const CLIENT_ASSETS_DIR = new URL('client/assets/', DIST);

interface EmittedAsset {
  href: string;
  css: string;
}

/** Every emitted client stylesheet, keyed by its public href. */
function emittedStyleAssets(): Map<string, EmittedAsset> {
  const assets = new Map<string, EmittedAsset>();
  for (const name of readdirSync(CLIENT_ASSETS_DIR)) {
    if (!name.endsWith('.css')) continue;
    const href = `${BASE}/client/assets/${name}`;
    assets.set(href, { href, css: readFileSync(new URL(name, CLIENT_ASSETS_DIR), 'utf8') });
  }
  return assets;
}

const assets = emittedStyleAssets();
const shadowAsset = assets.get(`${BASE}/client/assets/oe-probe-shadow-card.css`);

test('every emitted stylesheet references only resolved, served resources', () => {
  assert.ok(assets.size > 0, 'fixture emitted no stylesheets; build first');

  for (const asset of assets.values()) {
    const css = asset.css.replace(/\/\*[\s\S]*?\*\//g, '');
    // No source-relative reference survives into an emitted asset: a
    // `url(./x.png)` or a leftover `@import './y.css'` would resolve against
    // the asset directory and request a file that does not exist.
    assert.equal(
      /url\(\s*['"]?\.{1,2}\//.test(css),
      false,
      `${asset.href} carries a source-relative url() reference`,
    );
    assert.equal(/@import/.test(css), false, `${asset.href} still carries an unresolved @import`);
    // Every referenced URL resolves under the configured base to a file that
    // exists in the published tree.
    for (const [, url] of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
      if (url!.startsWith('data:')) continue;
      const resolved = new URL(url!, `http://fixture.test${asset.href}`);
      assert.ok(
        resolved.pathname.startsWith(`${BASE}/`),
        `${asset.href} references ${url}, outside the base`,
      );
      const relative = resolved.pathname.slice(`${BASE}/`.length);
      assert.ok(
        existsSync(new URL(relative, DIST)),
        `${asset.href} references ${url}, which is missing from dist-public/${relative}`,
      );
    }
  }
});

test('the shadow sheet is the raw authored copy and is self-contained', () => {
  assert.ok(shadowAsset, 'no emitted shadow stylesheet for probe-shadow-card');
  const source = readFileSync(
    new URL('../../app/base-path/components/probe-shadow-card.css', import.meta.url),
    'utf8',
  );
  assert.equal(shadowAsset.css, source, 'shadow CSS is copied verbatim');
  assert.equal(
    /@import/.test(shadowAsset.css.replace(/\/\*[\s\S]*?\*\//g, '')),
    false,
    'shadow CSS carries no @import',
  );
  assert.ok(shadowAsset.css.includes('--probe-shadow-imported-token:rgb(0,90,90)'));
  assert.ok(shadowAsset.css.includes("url('/sub/assets/probe-texture.png')"));
});

test('the light card paints its own asset and loads its own font', async ({ page }) => {
  const failures: string[] = [];
  page.on('response', (response) => {
    if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`);
  });
  await page.goto('light-probe', { waitUntil: 'load' });
  await page.waitForFunction((tag) => customElements.get(tag) !== undefined, CARD_TAG, {
    timeout: 30_000,
  });

  const measured = await page.evaluate(
    async ([cardTag]) => {
      const shell = document.querySelector(cardTag)?.querySelector('.card-shell');
      if (!shell) throw new Error('card shell missing');
      await document.fonts.ready;
      const background = getComputedStyle(shell).backgroundImage;
      const url = /url\(["']?(.*?)["']?\)/.exec(background)?.[1] ?? '';
      const fetched = url.startsWith('data:')
        ? { status: 200, type: 'data:' }
        : await fetch(url).then((response) => ({
            status: response.status,
            type: response.headers.get('content-type') ?? '',
          }));
      return {
        background,
        url,
        fetched,
        fontLoaded: document.fonts.check('16px ProbeCard'),
        fontFamily: getComputedStyle(shell.querySelector('.card-mark')!).fontFamily,
      };
    },
    [CARD_TAG],
  );

  expect(measured.url, `computed background-image: ${measured.background}`).not.toBe('');
  expect(measured.url, 'the image URL is base-prefixed and emitted').toContain('/sub/');
  expect(measured.fetched.status, `the painted asset ${measured.url} must be served`).toBe(200);
  expect(measured.fontFamily, 'the authored family reaches the element').toContain('ProbeCard');
  expect(measured.fontLoaded, `the @font-face file must load (${measured.url})`).toBe(true);
  expect(failures, 'no stylesheet or asset request may fail').toEqual([]);
});

test('the shadow card parses a self-contained sheet and loads its image', async ({ page }) => {
  const failures: string[] = [];
  page.on('response', (response) => {
    if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`);
  });
  await page.goto('light-probe', { waitUntil: 'load' });
  await page.waitForFunction((tag) => customElements.get(tag) !== undefined, SHADOW_TAG, {
    timeout: 30_000,
  });

  const measured = await page.evaluate(
    async ([shadowTag]) => {
      const host = document.querySelector(shadowTag)!;
      const root = host.shadowRoot;
      if (!root) throw new Error('shadow root missing');
      // The shadow sheet's resource, as the DSD-declared link delivers it.
      const link = root.querySelector('link[data-oe-static-styles]');
      const href = link?.getAttribute('href') ?? '';
      const text = await fetch(href).then((response) => response.text());
      // The sheet bytes are directly parseable by a constructed stylesheet:
      // no @import and no unresolved relative URL.
      const sheet = new CSSStyleSheet();
      let constructError = '';
      try {
        sheet.replaceSync(text);
      } catch (error) {
        constructError = String(error);
      }
      const tokenRule = [...sheet.cssRules].find((rule) =>
        rule.cssText.includes('--probe-shadow-imported-token'),
      );
      const card = root.querySelector('.shadow-card');
      if (!card) throw new Error('shadow card missing');
      const imported = root.querySelector('.probe-shadow-imported');
      const background = getComputedStyle(card).backgroundImage;
      const imageUrl = /url\(["']?(.*?)["']?\)/.exec(background)?.[1] ?? '';
      const imageStatus = imageUrl ? (await fetch(imageUrl)).status : 0;
      return {
        href,
        constructError,
        tokenRule: tokenRule?.cssText.slice(0, 80) ?? '',
        sheets: sheet.cssRules.length,
        imageUrl,
        imageStatus,
        borderColor: getComputedStyle(card).borderColor,
        importedColor: imported ? getComputedStyle(imported).color : 'missing',
      };
    },
    [SHADOW_TAG],
  );

  expect(measured.href, 'the shadow root declares its sheet resource').toBe(
    '/sub/client/assets/oe-probe-shadow-card.css',
  );
  expect(measured.constructError, 'a constructed sheet must accept the emitted bytes').toBe('');
  expect(measured.sheets, 'the emitted bytes parsed into rules').toBeGreaterThan(0);
  expect(measured.tokenRule, 'the token rule is present in the sheet').not.toBe('');
  expect(measured.borderColor, 'the token custom property applies').toBe('rgb(0, 90, 90)');
  expect(measured.importedColor, 'the imported rule applies inside the shadow tree').toBe(
    'rgb(120, 60, 0)',
  );
  expect(measured.imageUrl, 'the shadow sheet names its resolved asset').toContain(
    '/sub/assets/probe-texture.png',
  );
  expect(measured.imageStatus, 'the shadow card image is served').toBe(200);
  expect(failures, 'no stylesheet or asset request may fail').toEqual([]);
});

test.describe('resolved resources without client JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the server-declared sheets name served assets for the first paint', async ({ page }) => {
    const failures: string[] = [];
    page.on('response', (response) => {
      if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`);
    });
    await page.goto('light-probe');

    const measured = await page.evaluate(
      ([cardTag, shadowTag]) => {
        const shell = document.querySelector(cardTag)?.querySelector('.card-shell');
        const root = document.querySelector(shadowTag)?.shadowRoot;
        const shadowCard = root?.querySelector('.shadow-card');
        return {
          lightBackground: shell ? getComputedStyle(shell).backgroundImage : 'missing',
          lightFont: shell ? getComputedStyle(shell.querySelector('.card-mark')!).fontFamily : '',
          shadowBackground: shadowCard ? getComputedStyle(shadowCard).backgroundImage : 'missing',
          shadowBorder: shadowCard ? getComputedStyle(shadowCard).borderColor : 'missing',
          shadowImported: root?.querySelector('.probe-shadow-imported') !== null,
        };
      },
      [CARD_TAG, SHADOW_TAG] as const,
    );

    expect(measured.lightBackground, 'the light CSS url() resolves under the base').toContain(
      '/sub/assets/',
    );
    expect(measured.lightFont).toContain('ProbeCard');
    expect(measured.shadowBackground, 'the DSD shadow CSS url() resolves under the base').toContain(
      '/sub/assets/probe-texture.png',
    );
    expect(measured.shadowBorder, 'the shadow sheet rules apply without JS').toBe('rgb(0, 90, 90)');
    expect(measured.shadowImported, 'the DSD-rendered class exists without JS').toBe(true);
    expect(failures, 'no stylesheet or asset request may fail').toEqual([]);
  });
});

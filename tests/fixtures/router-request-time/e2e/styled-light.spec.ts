/**
 * Server-only LIGHT DOM CSS on a dynamic route. `/styled/:id` renders live
 * light components with Vite-processed external CSS (hashed assets in the
 * original document head) and one resolved raster asset; both components are
 * hydrate="none", so no island chunk is requested and the styling is purely
 * declarative.
 */
import { expect, test } from '@playwright/test';
import { islandClientPath, islandEntry, readPublic } from './fixture-helpers.ts';

const PAGE_COLOR = 'rgb(10, 10, 10)';
const BADGE_COLOR = 'rgb(0, 110, 90)';
const SHARED_COLOR = 'rgb(20, 40, 60)';

const STYLED_CSS_FILES = [
  `client/${islandEntry('styled-page-body').css?.[0]}`,
  `client/${islandEntry('styled-badge').css?.[0]}`,
] as const;

test.describe('server-only light CSS delivery', () => {
  test('emitted sheets carry the scoped rules and the resolved image asset', async ({
    request,
  }) => {
    const pageCss = readPublic(STYLED_CSS_FILES[0]);
    const badgeCss = readPublic(STYLED_CSS_FILES[1]);
    expect(pageCss).toContain('.styled-shared');
    expect(pageCss).toContain('.styled-page');
    expect(pageCss).toContain('.styled-shared{color:#14283c;letter-spacing:2px}');
    expect(pageCss).not.toContain('@import');
    expect(badgeCss).toContain('.styled-badge');
    expect(badgeCss).not.toContain('__VITE_ASSET__');
    expect(badgeCss).not.toMatch(/url\(\s*['"]?\.{1,2}\//);
    const imageUrl = /url\(([^)]+)\)/.exec(badgeCss)?.[1] ?? '';
    expect(imageUrl).toMatch(/^\/assets\/styled-badge-texture-[\w-]+\.png$/);

    const image = await request.get(imageUrl);
    expect(image.status()).toBe(200);
    expect(image.headers()['content-type']).toContain('image/png');
  });

  test('the request-time response declares both light sheets in the original head', async ({
    request,
  }) => {
    const response = await request.get('/styled/42');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('text/html');
    expect(response.headers()['cache-control']).toBe('private, no-cache');
    const html = await response.text();

    expect(html).toContain('<main id="styled-page-main" class="styled-page">');
    expect(html).toContain('<styled-page-body');
    expect(html).toContain('<styled-badge');
    expect(html).toContain('id=42');
    expect(html).toContain('badge');
    expect(html).not.toContain('<style data-oe-static-styles');

    const headOpen = html.indexOf('<head');
    const headClose = html.indexOf('</head>');
    const bodyOpen = html.indexOf('<body');
    expect(headClose).toBeGreaterThan(headOpen);
    expect(bodyOpen).toBeGreaterThan(headClose);
    const declared = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(
      (match) => match[1]!,
    );
    expect(new Set(declared).size).toBeGreaterThanOrEqual(2);
    for (const match of html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)) {
      expect(match.index!).toBeGreaterThan(headOpen);
      expect(match.index!).toBeLessThan(headClose);
      expect(match[1]).toMatch(/^\/client\/assets\/[\w-]+\.css$/);
    }

    let declaredCss = '';
    for (const href of new Set(declared)) {
      const asset = await request.get(href);
      expect(asset.status(), `GET ${href}`).toBe(200);
      expect(asset.headers()['content-type']).toContain('text/css');
      declaredCss += await asset.text();
    }
    expect(declaredCss).toContain('.styled-page');
    expect(declaredCss).toContain('.styled-badge');
    expect(declaredCss).toContain('.styled-shared');
  });

  test.describe('with JavaScript disabled', () => {
    test.use({ javaScriptEnabled: false });

    test('the external sheets style the server-only light tree', async ({ page }) => {
      const failures: string[] = [];
      page.on('response', (response) => {
        if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`);
      });
      await page.goto('/styled/42', { waitUntil: 'load' });
      const styles = await page.evaluate(() => {
        const pick = (selector: string, prop: string): string => {
          const element = document.querySelector(selector);
          return element ? getComputedStyle(element).getPropertyValue(prop) : 'missing';
        };
        return {
          page: pick('.styled-page', 'color'),
          param: pick('.styled-page .styled-shared', 'color'),
          badge: pick('.styled-badge', 'color'),
          badgeBackground: pick('.styled-badge', 'background-image'),
        };
      });
      expect(styles.page).toBe(PAGE_COLOR);
      expect(styles.param).toBe(SHARED_COLOR);
      expect(styles.badge).toBe(BADGE_COLOR);
      expect(styles.badgeBackground).toContain('/assets/');
      expect(failures).toEqual([]);
    });
  });

  test('hydrate="none" light hosts keep their content in the light DOM without island chunks', async ({
    page,
  }) => {
    const requested: string[] = [];
    page.on('request', (request) => requested.push(new URL(request.url()).pathname));
    await page.goto('/styled/42', { waitUntil: 'networkidle' });
    const state = await page.evaluate(() => {
      const badge = document.querySelector('styled-badge');
      const body = document.querySelector('styled-page-body');
      return {
        badgeHost: badge !== null,
        badgeShadow: badge?.shadowRoot ?? null,
        badgeChild: badge?.querySelector('.styled-badge')?.textContent ?? null,
        bodyHost: body !== null,
        bodyShadow: body?.shadowRoot ?? null,
        bodyChild: body?.querySelector('#styled-page-id')?.textContent ?? null,
      };
    });
    expect(state.badgeHost).toBe(true);
    expect(state.badgeShadow).toBeNull();
    expect(state.badgeChild).toContain('badge');
    expect(state.bodyHost).toBe(true);
    expect(state.bodyShadow).toBeNull();
    expect(state.bodyChild).toBe('id=42');
    expect(requested).not.toContain(islandClientPath('styled-badge'));
    expect(requested).not.toContain(islandClientPath('styled-page-body'));
    // Neither hydrate="none" host receives a client activation marker.
    const activateValues = await page.evaluate(() =>
      [...document.querySelectorAll('styled-badge, styled-page-body')].map((host) =>
        host.getAttribute('data-oe-activate'),
      ),
    );
    expect(activateValues).toEqual(['none', 'none']);
  });
});

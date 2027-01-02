/**
 * Shadow/DSD control experiment: the same live `probe-panel` component rendered
 * by a prerendered static route and by a request-time dynamic route. Both must
 * deliver the same DSD template and external marked stylesheet, style the
 * shadow tree without JS, and hydrate in place when JS runs.
 */
import { strict as assert } from 'node:assert/strict';
import { expect, test } from '@playwright/test';
import { publicFileExists, readPublic } from './fixture-helpers.ts';

const PANEL_COLOR = 'rgb(11, 77, 133)';
const PANEL_LINK =
  '<link rel="stylesheet" href="/client/assets/oe-probe-panel.css" data-oe-static-styles>';

function panelHostHtml(html: string): string {
  const match = /<probe-panel\b[\s\S]*?<\/probe-panel>/.exec(html);
  assert.ok(match, 'the nested shadow host must be serialized');
  return match[0];
}

test.describe('Shadow/DSD parity across static and dynamic routes', () => {
  test('the prerendered static route emits the DSD component and its marked sheet', async ({
    request,
  }) => {
    expect(publicFileExists('panel-static/index.html')).toBe(true);
    const html = readPublic('panel-static/index.html');
    const panel = panelHostHtml(html);
    expect(panel).toContain('<template shadowrootmode="open">');
    expect(panel).toContain('probe-panel-marker');
    expect(panel).toContain(PANEL_LINK);
    expect(html).not.toContain('<style data-oe-static-styles');

    expect(publicFileExists('client/assets/oe-probe-panel.css')).toBe(true);
    const css = readPublic('client/assets/oe-probe-panel.css');
    expect(css).toContain('.probe-panel-body');
    const response = await request.get('/client/assets/oe-probe-panel.css');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('text/css');
    expect(await response.text()).toBe(css);
  });

  test('the request-time dynamic route serializes the same component identically', async ({
    request,
  }) => {
    expect(publicFileExists('panel-dynamic/index.html')).toBe(false);
    const response = await request.get('/panel-dynamic?id=7');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('text/html');
    expect(response.headers()['cache-control']).toBe('private, no-cache');
    expect(response.headers()['content-security-policy']).toContain("default-src 'self'");
    const html = await response.text();
    expect(html).toContain('<p id="panel-dynamic-id">id=7</p>');
    expect(html).not.toContain('<style data-oe-static-styles');

    const staticHtml = readPublic('panel-static/index.html');
    expect(panelHostHtml(html)).toBe(panelHostHtml(staticHtml));
  });

  test('the shadow host hydrates in place and applies the marked sheet', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto('/panel-dynamic?id=7', { waitUntil: 'load' });
    const host = page.locator('probe-panel');
    await expect(host).toHaveAttribute('data-panel-ready', '1', { timeout: 10_000 });
    await expect(host.locator('#probe-panel-marker')).toHaveText('probe panel marker');
    const style = await page.evaluate(() => {
      const panel = document.querySelector('probe-panel');
      const body = panel?.shadowRoot?.querySelector('.probe-panel-body');
      if (!panel || !body) return null;
      const computed = getComputedStyle(body);
      return {
        hasShadow: panel.shadowRoot !== null,
        linkCount: panel.shadowRoot?.querySelectorAll('link[data-oe-static-styles]').length ?? 0,
        color: computed.color,
        paddingTop: computed.paddingTop,
        paddingLeft: computed.paddingLeft,
      };
    });
    expect(style).toEqual({
      hasShadow: true,
      linkCount: 1,
      color: PANEL_COLOR,
      paddingTop: '5px',
      paddingLeft: '7px',
    });
    expect(pageErrors).toEqual([]);
  });

  test.describe('with JavaScript disabled', () => {
    test.use({ javaScriptEnabled: false });

    for (const route of ['/panel-static', '/panel-dynamic?id=7']) {
      test(`the DSD sheet styles the shadow tree without JS (${route})`, async ({ page }) => {
        const failures: string[] = [];
        page.on('response', (response) => {
          if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`);
        });
        await page.goto(route, { waitUntil: 'load' });
        const inner = page.locator('probe-panel .probe-panel-body');
        await expect(inner, 'the DSD template rendered its content').toHaveCount(1);
        await expect(inner).toContainText('probe panel marker');
        expect(await inner.evaluate((el) => getComputedStyle(el).color)).toBe(PANEL_COLOR);
        expect(failures, 'no stylesheet or asset request may fail').toEqual([]);
      });
    }
  });
});

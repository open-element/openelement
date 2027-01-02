/**
 * Clean-slate component pages: static SSG component page, request-time dynamic
 * component page, error/404 consumers, action re-render, shadow CSS delivery,
 * and SSR -> client prop/hydration parity.
 */
import { expect, test } from '@playwright/test';
import { postForm, publicFileExists, readPublic } from './fixture-helpers.ts';

const CARD_SHADOW_CSS = 'client/assets/oe-generated-page-card.css';
const LIVE_SHADOW_CSS = 'client/assets/oe-generated-page-live.css';

test.describe('clean-slate component pages', () => {
  test('SSG: prerendered component host + DSD shadow + props as attributes', async ({
    request,
  }) => {
    expect(publicFileExists('generated/index.html')).toBe(true);
    const response = await request.get('/generated');
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('public, max-age=0, must-revalidate');
    const html = await response.text();
    expect(html).toBe(readPublic('generated/index.html'));
    expect(html).toMatch(/<generated-page-card\b/);
    expect(html).toContain('<template shadowrootmode="open">');
    expect(html).toContain('Generated page — SSG');
    expect(html).toContain('prerendered note');
    expect(html).toContain('title="Generated page — SSG"');
    expect(html).toContain('data-note="prerendered note"');
    expect(html).toContain('count="2"');
    expect(html).toContain('enabled=""');
    expect(html).toContain(
      '<link rel="stylesheet" href="/client/assets/oe-generated-page-card.css" data-oe-static-styles>',
    );
    expect(html).not.toContain('<style data-oe-static-styles');
    expect(publicFileExists(CARD_SHADOW_CSS)).toBe(true);
    expect(readPublic(CARD_SHADOW_CSS)).toContain('.generated-page-title');
  });

  test('request-time: the dynamic component page is served per request', async ({ request }) => {
    expect(publicFileExists('generated-live/index.html')).toBe(false);
    const response = await request.get('/generated-live');
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('private, no-cache');
    expect(response.headers()['content-security-policy']).toContain("default-src 'self'");
    const html = await response.text();
    expect(html).toMatch(/<generated-page-live\b/);
    expect(html).toContain('Generated page — request time');
    expect(html).toContain('served from dist/server');
    expect(html).toContain('count="3"');
    expect(html).toContain('enabled=""');
    expect(html).toContain(
      '<link rel="stylesheet" href="/client/assets/oe-generated-page-live.css" data-oe-static-styles>',
    );
    expect(publicFileExists(LIVE_SHADOW_CSS)).toBe(true);
    expect(readPublic(LIVE_SHADOW_CSS)).toContain('.generated-page-live-title');
  });

  test('error consumer: a throwing loader answers the 500 boundary channel', async ({
    request,
  }) => {
    const response = await request.get('/generated-boom');
    expect(response.status()).toBe(500);
    expect(response.headers()['cache-control']).toBe('no-store');
    const html = await response.text();
    expect(html).toContain('500 Internal Server Error');
    expect(html).not.toContain('error projector rendered');
    expect(html).not.toContain('generated normal');
  });

  test('not-found consumer: a loader Response 404 short-circuits the page', async ({ request }) => {
    const response = await request.get('/generated-missing');
    expect(response.status()).toBe(404);
    expect(response.headers()['cache-control']).toBe('no-store');
    const html = await response.text();
    expect(html).toContain('404 Not Found');
    expect(html).not.toContain('<generated-page-card');
  });

  test('action consumer: native POST re-renders the component page with 422 data', async ({
    request,
  }) => {
    const empty = await postForm(request, '/generated-live', { value: '' }, { maxRedirects: 0 });
    expect(empty.status()).toBe(422);
    expect(empty.headers()['cache-control']).toBe('no-store');
    const emptyHtml = await empty.text();
    expect(emptyHtml).toMatch(/<generated-page-live\b/);
    expect(emptyHtml).toContain('generated action: value required');

    const filled = await postForm(request, '/generated-live', { value: 'ok' }, { maxRedirects: 0 });
    expect(filled.status()).toBe(422);
    const filledHtml = await filled.text();
    expect(filledHtml).toContain('generated action: ok');
    expect(filledHtml).toMatch(/<generated-page-live\b/);
  });

  test('page-root shadow stylesheet applies without JS (declarative DSD link)', async ({
    browser,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    const failures: string[] = [];
    page.on('response', (response) => {
      if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`);
    });
    try {
      await page.goto('/generated', { waitUntil: 'load' });
      const evidence = await page.evaluate(() => {
        const host = document.querySelector('generated-page-card');
        const shadow = host?.shadowRoot ?? null;
        const title = shadow?.querySelector('.generated-page-title') ?? null;
        return {
          hostFound: host !== null,
          linkCount: shadow ? shadow.querySelectorAll('link[data-oe-static-styles]').length : 0,
          color: title === null ? null : getComputedStyle(title).color,
        };
      });
      expect(evidence.hostFound).toBe(true);
      expect(evidence.linkCount).toBe(1);
      expect(evidence.color).toBe('rgb(12, 34, 56)');
      expect(failures).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test('browser hydration: SSR props, nodes and shadow markup survive activation', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const TAG = 'generated-page-live';
      const capture = {
        seen: false,
        innerHTML: '',
        textContent: '',
        hostAttributes: null as Record<string, string | null> | null,
        propsSeed: null as string | null,
        titleNode: null as Element | null,
        mutations: 0,
      };
      (globalThis as unknown as { __oePageCapture: typeof capture }).__oePageCapture = capture;
      const originalDefine = customElements.define.bind(customElements);
      customElements.define = function (name, ctor, options) {
        if (name === TAG && !capture.seen) {
          const host = document.querySelector(TAG) as HTMLElement | null;
          const shadow = host?.shadowRoot ?? null;
          if (host !== null && shadow !== null) {
            capture.seen = true;
            capture.innerHTML = shadow.innerHTML;
            capture.textContent = shadow.textContent ?? '';
            capture.propsSeed = host.getAttribute('data-oe-props');
            capture.hostAttributes = {
              title: host.getAttribute('title'),
              dataNote: host.getAttribute('data-note'),
              count: host.getAttribute('count'),
              enabled: host.getAttribute('enabled'),
            };
            capture.titleNode = shadow.querySelector('#generated-page-live-title');
            const observer = new MutationObserver((records) => {
              capture.mutations += records.length;
            });
            observer.observe(shadow, {
              attributes: true,
              characterData: true,
              childList: true,
              subtree: true,
            });
          }
        }
        return originalDefine(name, ctor, options as ElementDefinitionOptions | undefined);
      };
    });

    await page.goto('/generated-live', { waitUntil: 'domcontentloaded' });
    const host = page.locator('generated-page-live');
    await expect(host).toHaveAttribute('data-card-ready', '1', { timeout: 15_000 });
    await page.waitForTimeout(100);

    const result = await page.evaluate(() => {
      const capture = (
        globalThis as unknown as {
          __oePageCapture: {
            seen: boolean;
            innerHTML: string;
            textContent: string;
            hostAttributes: Record<string, string | null> | null;
            propsSeed: string | null;
            titleNode: Element | null;
            mutations: number;
          };
        }
      ).__oePageCapture;
      const hostEl = document.querySelector('generated-page-live') as HTMLElement | null;
      const shadow = hostEl?.shadowRoot ?? null;
      return {
        capture: {
          seen: capture.seen,
          innerHTML: capture.innerHTML,
          textContent: capture.textContent,
          hostAttributes: capture.hostAttributes,
          propsSeed: capture.propsSeed,
          mutations: capture.mutations,
        },
        upgraded: hostEl !== null && hostEl.constructor !== HTMLElement,
        sameTitleNode:
          capture.titleNode !== null &&
          shadow !== null &&
          capture.titleNode === shadow.querySelector('#generated-page-live-title'),
        hostAttributesAfter: hostEl
          ? {
              title: hostEl.getAttribute('title'),
              dataNote: hostEl.getAttribute('data-note'),
              count: hostEl.getAttribute('count'),
              enabled: hostEl.getAttribute('enabled'),
            }
          : null,
        text: {
          title: shadow?.querySelector('#generated-page-live-title')?.textContent ?? null,
          note: shadow?.querySelector('#generated-page-live-note')?.textContent ?? null,
          count: shadow?.querySelector('#generated-page-live-count')?.textContent ?? null,
          enabled: shadow?.querySelector('#generated-page-live-enabled')?.textContent ?? null,
        },
        linkCount: shadow ? shadow.querySelectorAll('link[data-oe-static-styles]').length : 0,
        styleColor:
          shadow && shadow.querySelector('.generated-page-live-title')
            ? getComputedStyle(shadow.querySelector('.generated-page-live-title')!).color
            : null,
        htmlAfter: shadow?.innerHTML ?? '',
        textAfter: shadow?.textContent ?? '',
      };
    });

    expect(result.capture.seen).toBe(true);
    expect(result.upgraded).toBe(true);
    expect(result.sameTitleNode).toBe(true);
    expect(result.capture.hostAttributes).toEqual({
      title: 'Generated page — request time',
      dataNote: 'served from dist/server',
      count: '3',
      enabled: '',
    });
    expect(result.hostAttributesAfter).toEqual(result.capture.hostAttributes);
    expect(JSON.parse(result.capture.propsSeed ?? '{}')).toEqual({
      title: 'Generated page — request time',
      dataNote: 'served from dist/server',
      count: 3,
      enabled: true,
    });
    expect(result.text).toEqual({
      title: 'Generated page — request time',
      note: 'served from dist/server',
      count: '3',
      enabled: 'true',
    });
    expect(result.linkCount).toBe(1);
    expect(result.styleColor).toBe('rgb(12, 34, 56)');
    expect(result.htmlAfter).toBe(result.capture.innerHTML);
    expect(result.textAfter).toBe(result.capture.textContent);
    expect(result.capture.mutations).toBe(0);
  });
});

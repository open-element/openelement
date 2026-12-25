import { expect, test } from '@playwright/test';

test.describe('Web Awesome T2 DSD SSR via @openelement/router/lit', () => {
  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('renders Web Awesome Declarative Shadow DOM with live external stylesheets and zero inline <style>', async ({
      page,
      request,
    }) => {
      for (const cssPath of ['/wa-badge.css', '/wa-callout.css', '/wa-button.css']) {
        const res = await request.get(cssPath);
        expect(res.status(), `${cssPath} returns 200`).toBe(200);
      }

      for (const route of ['/reference/', '/zh/reference/']) {
        await page.goto(route);
        const badge = await page.evaluate(() => {
          const el = document.querySelector('wa-badge');
          const link = el?.shadowRoot?.querySelector<HTMLLinkElement>(
            'link[rel="stylesheet"][href="/wa-badge.css"]',
          );
          return {
            exists: Boolean(el),
            hasShadow: Boolean(el?.shadowRoot),
            hasLink: Boolean(link),
            sheetLoaded: Boolean(link?.sheet),
            hasInlineStyle: Boolean(el?.shadowRoot?.querySelector('style')),
            hasDeferHydration: Boolean(el?.hasAttribute('defer-hydration')),
            text: el?.textContent?.trim() ?? '',
          };
        });
        expect(badge.exists, route).toBe(true);
        expect(badge.hasShadow, route).toBe(true);
        expect(badge.hasLink, route).toBe(true);
        expect(badge.sheetLoaded, route).toBe(true);
        expect(badge.hasInlineStyle, route).toBe(false);
        expect(badge.hasDeferHydration, route).toBe(false);
        expect(badge.text.length, route).toBeGreaterThan(0);

        const callout = await page.evaluate(() => {
          const el = document.querySelector('wa-callout');
          const link = el?.shadowRoot?.querySelector<HTMLLinkElement>(
            'link[rel="stylesheet"][href="/wa-callout.css"]',
          );
          return {
            exists: Boolean(el),
            hasShadow: Boolean(el?.shadowRoot),
            hasLink: Boolean(link),
            sheetLoaded: Boolean(link?.sheet),
            hasInlineStyle: Boolean(el?.shadowRoot?.querySelector('style')),
            hasDeferHydration: Boolean(el?.hasAttribute('defer-hydration')),
          };
        });
        expect(callout, route).toEqual({
          exists: true,
          hasShadow: true,
          hasLink: true,
          sheetLoaded: true,
          hasInlineStyle: false,
          hasDeferHydration: false,
        });
      }

      await page.goto('/changelog/');
      const button = await page.evaluate(() => {
        const el = document.querySelector('wa-button');
        const link = el?.shadowRoot?.querySelector<HTMLLinkElement>(
          'link[rel="stylesheet"][href="/wa-button.css"]',
        );
        return {
          exists: Boolean(el),
          hasShadow: Boolean(el?.shadowRoot),
          hasLink: Boolean(link),
          sheetLoaded: Boolean(link?.sheet),
          hasInlineStyle: Boolean(el?.shadowRoot?.querySelector('style')),
          href: el?.getAttribute('href'),
        };
      });
      expect(button).toEqual({
        exists: true,
        hasShadow: true,
        hasLink: true,
        sheetLoaded: true,
        hasInlineStyle: false,
        href: '/guide/getting-started/',
      });
    });
  });

  test('keeps static badges/callouts zero-JS and hydrates interactive wa-button in place on visibility', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/reference/');
    // Static display Web Awesome components stay zero-JS (never registered client-side).
    const registeredOnReference = await page.evaluate(() => ({
      badge: customElements.get('wa-badge') !== undefined,
      callout: customElements.get('wa-callout') !== undefined,
    }));
    expect(registeredOnReference).toEqual({ badge: false, callout: false });

    await page.goto('/changelog/');
    await page.evaluate(() => {
      const el = document.querySelector('wa-button');
      (window as unknown as { __waBtn?: Element | null; __waShadow?: ShadowRoot | null }).__waBtn =
        el;
      (
        window as unknown as { __waBtn?: Element | null; __waShadow?: ShadowRoot | null }
      ).__waShadow = el?.shadowRoot ?? null;
    });
    const button = page.locator('wa-button').first();
    await button.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => customElements.get('wa-button') !== undefined);
    await expect(button).not.toHaveAttribute('defer-hydration');
    const inPlace = await page.evaluate(() => {
      const el = document.querySelector('wa-button');
      const win = window as unknown as {
        __waBtn?: Element | null;
        __waShadow?: ShadowRoot | null;
      };
      return el === win.__waBtn && el?.shadowRoot === win.__waShadow;
    });
    expect(inPlace).toBe(true);
    await button.click();
    await expect(page).toHaveURL(/\/guide\/getting-started\/$/);
    expect(errors).toEqual([]);
  });
});

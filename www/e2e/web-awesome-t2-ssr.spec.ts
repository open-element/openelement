import { expect, test } from '@playwright/test';

test.describe('Web Awesome T2 DSD SSR via @openelement/router/lit', () => {
  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('renders Web Awesome Declarative Shadow DOM with external stylesheets and zero inline <style>', async ({
      page,
    }) => {
      await page.goto('/reference/');
      const badge = await page.evaluate(() => {
        const el = document.querySelector('wa-badge');
        return {
          exists: Boolean(el),
          hasShadow: Boolean(el?.shadowRoot),
          hasLink: Boolean(
            el?.shadowRoot?.querySelector('link[rel="stylesheet"][href="/wa-badge.css"]'),
          ),
          hasInlineStyle: Boolean(el?.shadowRoot?.querySelector('style')),
          text: el?.textContent?.trim() ?? '',
        };
      });
      expect(badge.exists).toBe(true);
      expect(badge.hasShadow).toBe(true);
      expect(badge.hasLink).toBe(true);
      expect(badge.hasInlineStyle).toBe(false);
      expect(badge.text.length).toBeGreaterThan(0);

      const callout = await page.evaluate(() => {
        const el = document.querySelector('wa-callout');
        return {
          exists: Boolean(el),
          hasShadow: Boolean(el?.shadowRoot),
          hasLink: Boolean(
            el?.shadowRoot?.querySelector('link[rel="stylesheet"][href="/wa-callout.css"]'),
          ),
          hasInlineStyle: Boolean(el?.shadowRoot?.querySelector('style')),
        };
      });
      expect(callout).toEqual({
        exists: true,
        hasShadow: true,
        hasLink: true,
        hasInlineStyle: false,
      });

      await page.goto('/changelog/');
      const button = await page.evaluate(() => {
        const el = document.querySelector('wa-button');
        return {
          exists: Boolean(el),
          hasShadow: Boolean(el?.shadowRoot),
          hasLink: Boolean(
            el?.shadowRoot?.querySelector('link[rel="stylesheet"][href="/wa-button.css"]'),
          ),
          hasInlineStyle: Boolean(el?.shadowRoot?.querySelector('style')),
          href: el?.getAttribute('href'),
        };
      });
      expect(button.exists).toBe(true);
      expect(button.hasShadow).toBe(true);
      expect(button.hasLink).toBe(true);
      expect(button.hasInlineStyle).toBe(false);
      expect(button.href).toBe('/guide/getting-started/');
    });
  });

  test('hydrates Web Awesome islands lazily on visibility and clears defer-hydration', async ({
    page,
  }) => {
    await page.goto('/reference/');
    const badge = page.locator('wa-badge').first();
    await badge.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => customElements.get('wa-badge') !== undefined);
    await expect(badge).not.toHaveAttribute('defer-hydration');

    const callout = page.locator('wa-callout').first();
    await callout.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => customElements.get('wa-callout') !== undefined);
    await expect(callout).not.toHaveAttribute('defer-hydration');

    await page.goto('/changelog/');
    const button = page.locator('wa-button').first();
    await button.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => customElements.get('wa-button') !== undefined);
    await expect(button).not.toHaveAttribute('defer-hydration');
    await button.click();
    await expect(page).toHaveURL(/\/guide\/getting-started\/$/);
  });
});

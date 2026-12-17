import { expect, test } from '@playwright/test';

test('packed UnoCSS delivers document, shadow and nested page styles', async ({
  page,
  request,
}) => {
  await page.goto('/');
  for (const tag of ['packed-lab', 'probe-card']) {
    await expect
      .poll(() =>
        page.locator(tag).evaluate((el) => el.constructor === customElements.get(el.localName)),
      )
      .toBe(true);
  }
  const card = page.locator('probe-card');
  const layout = page.locator('probe-shadow-layout');
  const nested = layout.locator('probe-nested-page .probe-nested-utility');
  await expect(page.locator('packed-lab .packed-lab')).toHaveCSS('padding-top', '24px');
  await expect(card.locator('.probe-shadow-utility')).toHaveCSS('padding-top', '16px');
  await expect(nested).toHaveCSS('padding-top', '36px');
  await expect(nested).toHaveCSS('--probe-paper', /^\s*#f8f9fa\s*$/);
  const layoutUrls = await layout.evaluate((el) =>
    Array.from(
      el.shadowRoot!.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]'),
      (link) => link.href,
    ),
  );
  expect(layoutUrls.length).toBeGreaterThan(0);
  if (process.env.OE_PACKED_VARIANT === 'unocss-dev') {
    await expect(
      page.locator('head link[rel=stylesheet][href*="unocss-document"]').first(),
    ).toBeAttached();
    return;
  }
  await expect(page.locator('.probe-document-utility')).toHaveCSS('margin-top', '12px');
  await expect(card.locator('.probe-card')).toHaveCSS('padding-top', '12px');
  await expect(card.locator('.probe-card')).toHaveCSS('gap', '8px');
  await expect(layout.locator('.probe-layout-shell')).toHaveCSS('padding-top', '20px');
  await expect(page.locator('html')).toHaveCSS('--probe-paper', /^\s*#f8f9fa\s*$/);
  await expect(page.locator('html')).toHaveCSS('--probe-brand', /\S/);
  // Compare pixels across engines that serialize the same colour differently.
  expect(
    await nested.evaluate((el) => {
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.fillStyle = getComputedStyle(el).backgroundColor;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    }),
  ).toEqual([248, 249, 250, 255]);
  expect(
    await page.evaluate(() => {
      const heading = document.createElement('h1');
      const list = document.createElement('ul');
      list.append(document.createElement('li'));
      document.body.append(heading, list);
      return [getComputedStyle(heading).marginTop, getComputedStyle(list).listStyleType];
    }),
  ).toEqual(['0px', 'none']);
  const head = await page
    .locator('head link[rel=stylesheet]')
    .evaluateAll((links) => links.map((link) => (link as HTMLLinkElement).href));
  expect(head.length).toBeGreaterThan(0);
  const { component, urls } = await card.evaluate((el) => {
    const root = el.shadowRoot!;
    return {
      component: root.querySelector<HTMLLinkElement>('link[data-oe-static-styles]')!.href,
      urls: Array.from(
        root.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]'),
        (link) => link.href,
      ),
    };
  });
  const sheets = new Map<string, string>();
  for (const url of new Set([...head, ...urls, ...layoutUrls, component])) {
    const response = await request.get(url);
    expect(response.ok(), url).toBe(true);
    sheets.set(url, await response.text());
  }
  expect(sheets.get(component)).toBeTruthy();
  expect(sheets.get(component)).not.toMatch(/box-sizing:\s*border-box/);
  expect([...sheets.values()].join('\n')).toMatch(/\.p-4\s*\{/);
  expect(layoutUrls.map((url) => sheets.get(url)).join('\n')).toMatch(/\.p-9\s*\{/);
});

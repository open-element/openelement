import { expect, test } from '@playwright/test';

test('bilingual navigation, examples and search work', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('native Web Components');
  await page.getByLabel('Route', { exact: true }).check();
  await expect(page.locator('pre.route')).toBeVisible();
  await page.getByRole('button', { name: 'Search docs' }).click();
  await page.getByRole('searchbox').fill('routing');
  await expect(page.locator('dialog li').first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('link', { name: '中文' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh');
  await page.getByRole('link', { name: '快速开始' }).click();
  await expect(page.getByRole('heading', { name: '环境要求' })).toBeVisible();
});

test('documentation remains readable without JavaScript', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  try {
    const page = await context.newPage();
    await page.goto('/core/components');
    await expect(page.getByRole('heading', { name: '声明组件' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Declare a component' })).toBeVisible();
    await page.getByRole('link', { name: '中文' }).click();
    await expect(page.getByRole('heading', { name: '声明组件' })).toBeVisible();
  } finally {
    await context.close();
  }
});

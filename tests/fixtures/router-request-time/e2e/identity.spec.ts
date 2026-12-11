import { expect, test } from '@playwright/test';

test('the browser carries the action cookie through PRG, isolated from a fresh context', async ({
  browser,
}) => {
  const signedIn = await browser.newContext({ javaScriptEnabled: false });
  const anonymous = await browser.newContext({ javaScriptEnabled: false });

  try {
    const page = await signedIn.newPage();
    await page.goto('/set-header');
    await expect(page.locator('#identity')).toHaveText('anonymous');
    const posted = page.waitForResponse((response) => response.request().method() === 'POST');
    await page.getByRole('button', { name: 'go' }).click();
    const redirect = await posted;
    expect(redirect.status()).toBe(303);
    expect(await redirect.headerValue('cache-control')).toBe('no-store');
    await expect(page).toHaveURL(/\/set-header\?done=1$/);
    await expect(page.locator('#identity')).toHaveText('session');
    expect(await signedIn.cookies(page.url())).toEqual([
      expect.objectContaining({
        name: 'oe_session',
        value: 'stub-ok',
        httpOnly: true,
        path: '/',
        sameSite: 'Lax',
      }),
    ]);

    const other = await anonymous.newPage();
    const response = await other.goto(page.url());
    expect(await response?.headerValue('cache-control')).toBe('private, no-cache');
    await expect(other.locator('#identity')).toHaveText('anonymous');
    await expect(page.locator('#identity')).toHaveText('session');
  } finally {
    await Promise.all([signedIn.close(), anonymous.close()]);
  }
});

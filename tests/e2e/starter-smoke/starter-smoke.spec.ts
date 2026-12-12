import { expect, test } from '@playwright/test';

const PAPER = 'rgb(255, 255, 255)';

test('document utilities style the body, navigation and page cards', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('body')).toHaveCSS('background-color', PAPER);
  const links = page.locator('header.site-head nav a');
  await expect(links).toHaveCount(3);
  const [home, about] = await links.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right };
    }),
  );
  expect(about.left - home.right).toBeGreaterThan(4);
  const card = page.locator('main section:has(my-counter)').first();
  const style = await card.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { padding: cs.paddingLeft, radius: cs.borderTopLeftRadius };
  });
  expect(parseFloat(style.padding), 'the page card carries its padding utility').toBeGreaterThan(0);
  expect(parseFloat(style.radius), 'the page card carries its radius utility').toBeGreaterThan(0);
});

test('counter controls support clicks and keyboard activation', async ({ page }) => {
  await page.goto('/');
  const counter = page.locator('my-counter');
  await expect(counter).toBeVisible();
  await page.evaluate(() => customElements.whenDefined('my-counter'));
  const plus = counter.getByRole('button', { name: '+' });
  await expect(plus).toHaveAccessibleName('Increase count (+)');
  await expect(plus).toHaveCSS('width', '44px');
  await expect(plus).toHaveCSS('height', '44px');
  await plus.click();
  await expect(counter.locator('#count')).toHaveText('1');
  await plus.click();
  await expect(counter.locator('#count')).toHaveText('2');
  await counter.getByRole('button', { name: '-' }).click();
  await expect(counter.locator('#count')).toHaveText('1');
  await plus.press('Enter');
  await expect(counter.locator('#count')).toHaveText('2');
  await expect(plus).toHaveCSS('outline-width', '3px');
});

test.describe('mobile without JavaScript', () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 800 } });
  test('the initial count and guide remain available without inactive controls', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('my-counter #count')).toHaveText('0');
    await expect(page.locator('my-counter button').first()).toBeHidden();
    await expect(page.locator('live-timer #elapsed')).toHaveCount(0);
    const notice = page.locator('live-timer + noscript');
    await expect(notice).toBeVisible();
    expect(await notice.innerText()).toBe('Enable JavaScript to start the timer.');
    await expect(page.getByRole('link', { name: /Build your first route/ })).toHaveAttribute(
      'href',
      'https://openelement.org/guide/getting-started/',
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  });
});

test('cold About loads no JavaScript and plain navigation reaches both Home islands', async ({
  page,
}) => {
  const requestedScripts: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'script' || /\.[cm]?js$/.test(new URL(request.url()).pathname)) {
      requestedScripts.push(request.url());
    }
  });
  const response = await page.goto('/about');
  expect(response?.status()).toBe(200);
  const aboutHtml = await response!.text();
  expect(aboutHtml).not.toMatch(/<script\b|rel=["']modulepreload["']|data-open-island-prefetch/i);
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.locator('body')).toHaveCSS('background-color', PAPER);
  expect(requestedScripts).toEqual([]);

  const [homeResponse] = await Promise.all([
    page.waitForResponse((response) => response.request().isNavigationRequest()),
    page.getByRole('link', { name: 'home page', exact: true }).click(),
  ]);
  expect(await homeResponse.text()).toContain('id="count"');
  const counter = page.locator('my-counter');
  await expect(counter.locator('#count')).toHaveText('0');
  await page.evaluate(() => customElements.whenDefined('my-counter'));
  await counter.getByRole('button', { name: '+' }).click();
  await expect(counter.locator('#count')).toHaveText('1');
  await counter.getByRole('button', { name: '-' }).click();
  await expect(counter.locator('#count')).toHaveText('0');
  const timer = page.locator('live-timer #elapsed');
  const first = await timer.innerText();
  await expect(timer).not.toHaveText(first, { timeout: 5_000 });
});

test('unknown route is a 404 status, not a 200 fallback (#922)', async ({ page }) => {
  const response = await page.goto('/definitely-not-a-page');
  expect(response?.status()).toBe(404);
  await expect(page.locator('h1')).toContainText('404');
});

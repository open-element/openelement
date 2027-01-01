import { expect, test } from '@playwright/test';

test('client-only timer ticks in Light DOM with document utility styles', async ({ page }) => {
  await page.goto('/');
  const timer = page.locator('live-timer');
  await expect(timer).toBeVisible();
  const timerRoot = timer.locator('[role="timer"]');
  await expect(timerRoot).toBeVisible();
  await expect(timerRoot).toHaveAttribute('aria-label', 'Time elapsed on this page');
  await expect(timerRoot).toHaveAttribute('aria-live', 'off');
  expect(await timer.evaluate((el) => el.shadowRoot)).toBeNull();
  const elapsed = timer.locator('.tabular-nums');
  await expect(elapsed).not.toHaveText(await elapsed.innerText(), { timeout: 5000 });
  await expect(timer.getByRole('timer')).toHaveText(/\d+\.\d\s+seconds on this page/);
  await expect(timer.locator('> div')).toHaveCSS('display', 'inline-flex');
  await expect(elapsed).toHaveCSS('font-variant-numeric', 'tabular-nums');
  await expect(page.locator('.timer-note')).toBeHidden();
  const button = page.locator('my-counter button').first();
  for (const [colorScheme, ink, paper] of [
    ['light', 'rgb(21, 21, 21)', 'rgb(247, 247, 247)'],
    ['dark', 'rgb(242, 242, 242)', 'rgb(14, 14, 14)'],
  ] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('body')).toHaveCSS('background-color', paper);
    await expect(page.locator('main code').first()).toHaveCSS('color', ink);
    await expect(elapsed).toHaveCSS('color', ink);
    await expect(button).toHaveCSS('background-color', ink);
    await expect(button).toHaveCSS('color', paper);
  }
});

test('timer can be paused and resumed', async ({ page }) => {
  await page.goto('/');
  const timer = page.locator('live-timer');
  const pause = timer.getByRole('button', { name: 'Pause' });
  await expect(pause).toBeVisible();
  await pause.click();
  const resume = timer.getByRole('button', { name: 'Resume' });
  await expect(resume).toBeVisible();
  const pausedValue = await timer.locator('.tabular-nums').innerText();
  await page.waitForTimeout(300);
  await expect(timer.locator('.tabular-nums')).toHaveText(pausedValue);
  await resume.click();
  await expect(timer.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(timer.locator('.tabular-nums')).not.toHaveText(pausedValue, { timeout: 5_000 });
});

test('scroll position is restored on back navigation (#943)', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 420 });
  await page.goto('/');
  await page.evaluate(() => globalThis.scrollTo(0, 9999));
  const scrollY = () => page.evaluate(() => globalThis.scrollY);
  await expect.poll(scrollY).toBeGreaterThan(100);
  await page.goto('/about');
  await page.goBack();
  await expect.poll(scrollY).toBeGreaterThan(100);
});

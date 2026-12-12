import { expect, test } from '@playwright/test';

test('client-only timer ticks and adopts its own shadow stylesheet', async ({ page }) => {
  await page.goto('/');
  const timer = page.locator('live-timer');
  await expect(timer).toBeVisible();
  const elapsed = timer.locator('#elapsed');
  await expect(elapsed).not.toHaveText(await elapsed.innerText(), { timeout: 5000 });
  await expect(timer.getByRole('timer')).toHaveText(/\d+\.\d\s+seconds on this page/);
  await expect(timer).toHaveCSS('display', 'inline-block');
  await expect(elapsed).toHaveCSS('font-variant-numeric', 'tabular-nums');
  expect(
    await timer.evaluate((host) => {
      const sheets = host.shadowRoot!.adoptedStyleSheets;
      return sheets.length === 1 && sheets[0] instanceof CSSStyleSheet;
    }),
  ).toBe(true);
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

for (const scenario of ['alone', 'after third-party clicks', 'after clicks inside a live island']) {
  test(`a click before idle hydration replays once ${scenario} (#942)`, async ({ page }) => {
    await page.addInitScript(() => {
      const pending: IdleRequestCallback[] = [];
      window.requestIdleCallback = (callback) => pending.push(callback);
      document.addEventListener('oe-test-release-idle', () => {
        for (const callback of pending.splice(0)) {
          callback({ didTimeout: false, timeRemaining: () => 0 });
        }
      });
    });
    await page.goto('/');
    const counter = page.locator('my-counter');
    await expect(counter).toBeVisible();
    await expect(counter.locator('#count')).toHaveText('0');
    expect(await page.evaluate(() => customElements.get('my-counter') === undefined)).toBe(true);

    // Neither unrelated custom elements nor already active islands should fill the replay queue.
    if (scenario === 'after third-party clicks') {
      await page.evaluate(() => {
        const prefixes = ['sl', 'md-filled', 'ion', 'vaadin', 'lion', 'fast', 'mui', 't'];
        for (let i = 0; i < 64; i++) {
          const host = document.createElement(`${prefixes[i % prefixes.length]}-foreign-${i}`);
          const button = document.createElement('button');
          button.textContent = `foreign-${i}`;
          host.appendChild(button);
          document.body.appendChild(host);
          button.click();
        }
      });
    } else if (scenario === 'after clicks inside a live island') {
      const timer = page.locator('live-timer');
      await expect(timer.locator('#elapsed')).toBeVisible();
      await timer.evaluate((host) => {
        for (let index = 0; index < 64; index++) {
          const target = document.createElement('button');
          host.shadowRoot!.append(target);
          target.click();
        }
      });
    }
    // Exercise framework replay with a visible SSR control while idle is held.
    // The starter normally hides controls until the island upgrades.
    await counter.evaluate((host) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('button { display: inline-flex !important; }');
      host.shadowRoot!.adoptedStyleSheets.push(sheet);
    });
    const plus = counter.getByRole('button', { name: 'Increase count (+)' });
    await plus.click();
    await page.evaluate(() => document.dispatchEvent(new Event('oe-test-release-idle')));
    await expect
      .poll(() => page.evaluate(() => customElements.get('my-counter') !== undefined))
      .toBe(true);
    await expect(counter.locator('#count')).toHaveText('1');
    await plus.click();
    await expect(counter.locator('#count')).toHaveText('2');
  });
}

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

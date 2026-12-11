/**
 * E2E: Theme System
 *
 * Verifies the dark/light theme toggle:
 *   - Theme toggle element is present
 *   - Clicking toggle switches theme
 *   - Theme state is persisted to localStorage
 *   - Initial theme follows prefers-color-scheme when nothing is saved
 *   - data-theme attribute is updated on document
 */

import { expect, type Page, test } from '@playwright/test';

/**
 * The toggle button is the user-visible control ("Toggle theme"); Playwright
 * role locators pierce the open shadow roots of app-layout and
 * open-theme-toggle natively, so no ad-hoc shadow walking is needed.
 */
async function clickThemeToggle(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Toggle theme' }).click();
}

async function waitForThemeChange(page: Page, before: string | null): Promise<void> {
  await page.waitForFunction((prev) => {
    return document.documentElement.getAttribute('data-theme') !== prev;
  }, before);
}

/**
 * Wait for <open-theme-toggle> to be fully upgraded:
 * DSD hydration + _initTheme() must complete before clicks work.
 * The host carries a data-theme attribute once _initTheme() ran during
 * onDsdHydrated().
 */
async function waitForToggleReady(page: Page): Promise<void> {
  await expect(page.locator('open-theme-toggle')).toHaveAttribute('data-theme', /^(light|dark)$/, {
    timeout: 10000,
  });
}

test.describe('Theme Toggle', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/guide/getting-started/');
    await page.waitForLoadState('networkidle');
    await waitForToggleReady(page);
  });

  test('theme toggle button is exposed with an accessible name', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'Toggle theme' })).toBeVisible();
  });

  test('theme toggle has shadow root', async ({ page }) => {
    const hasShadowRoot = await page
      .locator('open-theme-toggle')
      .evaluate((el) => el.shadowRoot !== null);
    expect(hasShadowRoot).toBe(true);
  });

  test('clicking theme toggle changes data-theme on document', async ({ page }) => {
    const themeBefore = await page.evaluate(() => {
      return document.documentElement.getAttribute('data-theme');
    });

    await clickThemeToggle(page);

    await waitForThemeChange(page, themeBefore);
    const themeAfter = await page.evaluate(() => {
      return document.documentElement.getAttribute('data-theme');
    });
    expect(themeAfter).not.toBe(themeBefore);
  });

  test('theme is persisted to localStorage after toggle', async ({ page }) => {
    await clickThemeToggle(page);

    // Check localStorage
    const stored = await page.evaluate(() => {
      return localStorage.getItem('open-theme');
    });
    expect(stored).toMatch(/^(light|dark)$/);
  });

  test('multiple toggles cycle between dark and light', async ({ page }) => {
    const themeBefore = await page.evaluate(() => {
      return document.documentElement.getAttribute('data-theme');
    });

    await clickThemeToggle(page);
    await waitForThemeChange(page, themeBefore);
    const themeAfter1 = await page.evaluate(() => {
      return document.documentElement.getAttribute('data-theme');
    });
    expect(themeAfter1).not.toBe(themeBefore);

    await clickThemeToggle(page);
    await waitForThemeChange(page, themeAfter1);
    const themeAfter2 = await page.evaluate(() => {
      return document.documentElement.getAttribute('data-theme');
    });
    expect(themeAfter2).toBe(themeBefore);
  });

  test('the home route keeps the theme control and repaints its canvas', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    // The homepage canvas is a two-theme surface now: both locale controls
    // are rendered, the active one is visible, and flipping it repaints every
    // home region (header, hero, code surface, footer) — not just the button.
    await waitForToggleReady(page);
    const toggle = page.locator('open-theme-toggle');
    await expect(toggle).toBeVisible();

    const readSurfaces = () =>
      page.evaluate(() => {
        const home = document.querySelector('.page-home') as HTMLElement;
        const pre = document.querySelector('.home-source pre') as HTMLElement;
        return {
          theme: document.documentElement.getAttribute('data-theme'),
          canvas: getComputedStyle(document.body).backgroundColor,
          ground: getComputedStyle(home).backgroundColor,
          ink: getComputedStyle(home.querySelector('h1') as HTMLElement).color,
          header: getComputedStyle(document.querySelector('.oe-site-header')!).backgroundColor,
          footer: getComputedStyle(document.querySelector('footer') as HTMLElement).backgroundColor,
          code: getComputedStyle(pre).backgroundColor,
        };
      });
    const before = await readSurfaces();
    await clickThemeToggle(page);
    await waitForThemeChange(page, before.theme);
    const expectedHeader = (await readSurfaces()).ground;
    await expect
      .poll(async () => (await readSurfaces()).header, {
        message: 'the site header settles to the new opaque canvas color',
      })
      .toBe(expectedHeader);
    const after = await readSurfaces();
    expect(after.theme).not.toBe(before.theme);
    for (const key of ['canvas', 'ground', 'ink', 'header', 'footer', 'code'] as const) {
      expect(after[key], `${key} must follow data-theme on the homepage`).not.toBe(before[key]);
    }
  });
});

test.describe('Theme initialization', () => {
  // theme-init.js runs synchronously in <head> before first paint: with no
  // saved theme the initial data-theme must follow prefers-color-scheme
  // exactly. A dark first paint that later flips to light is the FOUC this
  // contract exists to prevent, so both directions are asserted strictly.
  test('initial theme is light when prefers-color-scheme is light and nothing is saved', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/');
    const theme = await page.evaluate(() => {
      return document.documentElement.getAttribute('data-theme');
    });
    expect(theme).toBe('light');
    // theme-init.js must have run synchronously before first paint.
    const themeInit = await page.evaluate(() => {
      return document.documentElement.dataset.themeInit;
    });
    expect(themeInit).toBe('1');
  });

  test('initial theme is dark when prefers-color-scheme is dark and nothing is saved', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/');
    const theme = await page.evaluate(() => {
      return document.documentElement.getAttribute('data-theme');
    });
    expect(theme).toBe('dark');
    // theme-init.js must have run synchronously before first paint.
    const themeInit = await page.evaluate(() => {
      return document.documentElement.dataset.themeInit;
    });
    expect(themeInit).toBe('1');
  });
});

test.describe('linked styles on the initial document', () => {
  test.use({ javaScriptEnabled: false });

  test('shadow wrappers and highlighted tokens are styled without JavaScript', async ({ page }) => {
    await page.goto('/contributing/');
    await expect(page.locator('open-button .button-wrapper').first()).toHaveCSS(
      'display',
      'contents',
    );
    await expect(page.locator('open-code-block .code-block-wrapper')).toHaveCSS(
      'display',
      'contents',
    );
    const token = page.locator('pre.shiki .hc-f').first();
    await expect(token).toHaveCSS('color', 'rgb(111, 66, 193)');
    const plainCode = page.locator('pre.shiki .line').first();
    await expect(plainCode).toHaveCSS(
      'color',
      await page
        .locator('pre.shiki')
        .first()
        .evaluate((block) => getComputedStyle(block).color),
    );
  });
});

test('enhancing a code block preserves the server-rendered font stack', async ({
  browser,
  page,
}) => {
  const staticPage = await browser.newPage({ javaScriptEnabled: false, colorScheme: 'light' });
  try {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/contributing/');
    await staticPage.goto(page.url());

    const selector = 'open-code-block pre.shiki';
    const initialFont = await staticPage.locator(selector).evaluate((el) => {
      return getComputedStyle(el).fontFamily;
    });
    await expect(page.locator('open-code-block')).toHaveAttribute('data-theme', 'light');
    await expect(page.locator(selector)).toHaveCSS('font-family', initialFont);
  } finally {
    await staticPage.close();
  }
});

test.describe('print media', () => {
  // The sheet's ONE paper remap of an OS-owned token must yield to the
  // forced-colors palette: at equal specificity the later block wins, so the
  // print block is ordered BEFORE the forced-colors layers. Pre-fix the
  // cascade read white for a forced-colors reader who printed (measured in
  // all three engines), which is the inversion www/site-css.css now pins.
  test('a forced-colors reader who prints keeps the OS palette', async ({ page }) => {
    const read = () =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--site-panel-selected').trim(),
      );
    await page.emulateMedia({ media: 'print', forcedColors: 'none' });
    await page.goto('/');
    expect((await read()).toLowerCase(), 'paper keeps the site paper value').toBe('white');
    await page.emulateMedia({ media: 'screen', forcedColors: 'active' });
    expect((await read()).toLowerCase(), 'the OS palette owns the screen').toBe('canvas');
    await page.emulateMedia({ media: 'print', forcedColors: 'active' });
    expect((await read()).toLowerCase(), 'the OS palette must still win on paper').toBe('canvas');
  });
});

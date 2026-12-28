import { expect, test } from '@playwright/test';

test('homepage: live DSD island, Basecoat X-Ray tabs, theme and two-lane sync', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Build with');

  // Left lane of the hero: real compiled oe element, shadow DSD, signals + validation.
  const seats = page.locator('oe-hero-island #hero-seats');
  await expect(seats).toHaveValue('3');
  await seats.fill('0');
  await expect(page.locator('oe-hero-island [role="alert"]')).toBeVisible();
  await expect(page.locator('oe-hero-island output')).toHaveText('—');
  await seats.fill('4');
  await expect(page.locator('oe-hero-island [role="alert"]')).toHaveCount(0);
  await expect(page.locator('oe-hero-island output')).toHaveText('$96');

  // Right: Basecoat tabs driven by a light-DOM oe element; four views.
  await expect(page.getByRole('tab', { name: /01 SSR HTML/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('[data-xray-panel="ssr"]')).toBeVisible();
  await expect(page.locator('[data-xray-panel="ssr"]')).toContainText('<oe-hero-island');
  await page.getByRole('tab', { name: /02 DSD/ }).click();
  await expect(page.locator('[data-xray-panel="dsd"]')).toBeVisible();
  await expect(page.locator('[data-xray-panel="dsd"]')).toContainText('shadowrootmode="open"');
  await page.getByRole('tab', { name: /03 Island JS/ }).click();
  await expect(page.locator('[data-xray-panel="js"] [data-island="oe-hero-island"]')).toBeVisible();
  await expect(page.locator('[data-xray-panel="js"]')).toContainText('gzip');

  // No-JS Snapshot switch swaps the tabs for the static snapshot and back.
  await page.getByRole('button', { name: 'No-JS Snapshot' }).click();
  await expect(page.locator('[data-nojs-snapshot]')).toBeVisible();
  await expect(page.locator('[data-xray-panel="js"]')).toBeHidden();
  await page.getByRole('button', { name: 'No-JS Snapshot' }).click();
  await expect(page.locator('[data-xray-panel="js"]')).toBeVisible();
  await expect(page.locator('[data-nojs-snapshot]')).toBeHidden();

  // Below the fold: two lanes share one CustomEvent and root design tokens.
  await page.locator('#lanes').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => {
    const lit = document.querySelector('oe-lit-quote');
    return (
      Boolean(customElements.get('oe-lit-quote')) &&
      lit !== null &&
      !lit.hasAttribute('defer-hydration')
    );
  });
  const leftTotal = page.locator('oe-quote-lane [data-quote-total]');
  const rightTotal = page.locator('oe-lit-quote [data-lit-total]');
  await expect(leftTotal).toHaveText('$72');
  await expect(rightTotal).toHaveText('$72');

  await page.locator('oe-quote-lane [data-quote-step="1"]').click();
  await expect(leftTotal).toHaveText('$96');
  await expect(rightTotal).toHaveText('$96');

  await page.locator('oe-lit-quote [data-lit-step="1"]').click();
  await expect(rightTotal).toHaveText('$120');
  await expect(leftTotal).toHaveText('$120');

  // Theme Sync: one header switch flips both shadow trees through :root tokens.
  const laneColors = () =>
    page.evaluate(() => {
      // Both shadow trees read the same :root foreground token: the compiled
      // island's host text colour and the Lit card's text colour must flip
      // together when the header switch changes the theme.
      const hero = document.querySelector('oe-hero-island')?.shadowRoot?.querySelector('.island');
      const lit = document.querySelector('oe-lit-quote')?.shadowRoot?.querySelector('.lit-card');
      return [hero ? getComputedStyle(hero).color : '', lit ? getComputedStyle(lit).color : ''];
    });
  const lightColors = await laneColors();
  await page.locator('[data-theme-toggle]').click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  const darkColors = await laneColors();
  expect(darkColors[0]).not.toBe(lightColors[0]);
  expect(darkColors[1]).not.toBe(lightColors[1]);
  expect(darkColors[0]).toBe(darkColors[1]);
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/dark/);

  // Language switch keeps the page and flips the document language.
  await page.getByRole('link', { name: '中文' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('用浏览器原生能力');
  await page.getByRole('link', { name: '开始构建' }).click();
  await expect(page.getByRole('heading', { name: '环境要求' })).toBeVisible();
});

test('Lit runtime and island chunks are loaded on demand; docs never fetch Lit', async ({
  page,
}) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  expect(
    requests.some((url) => /\/lit-[^/]+\.js|\/lit-hydrate-|island-oe-lit-quote/.test(url)),
  ).toBe(false);
  expect(requests.some((url) => /basecoat/i.test(url))).toBe(false);
  expect(requests.some((url) => /\/island-oe-(hero-island|xray-tabs)/.test(url))).toBe(true);

  await page.locator('#lanes').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => Boolean(customElements.get('oe-lit-quote')));
  await expect
    .poll(() => requests.some((url) => /\/lit-[^/]+\.js/.test(url)), { timeout: 15_000 })
    .toBe(true);
  expect(requests.some((url) => /\/lit-hydrate-[^/]+\.js/.test(url))).toBe(true);

  requests.length = 0;
  await page.goto('/core/components');
  await page.waitForLoadState('networkidle');
  expect(
    requests.some((url) => /\/client\/islands\/(island-|lit-|lit-hydrate-|activate-)/.test(url)),
  ).toBe(false);
  expect(requests.some((url) => /\/lit[^/]*\.js/.test(url))).toBe(false);
  expect(requests.some((url) => /basecoat/i.test(url))).toBe(false);
  const html = await page.content();
  expect(html).not.toContain('oe-hero-island');
  expect(html).not.toContain('oe-lit-quote');
  expect(html).not.toContain('oe-xray-tabs');
});

test('absence of JavaScript leaves the hero, docs and language switch readable', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  try {
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Build with');
    // The DSD shadow tree paints the live island; the static snapshot is the
    // X-Ray fallback; the tabs and toggle stay hidden without JS.
    await expect(page.locator('oe-hero-island h2')).toContainText('Live seat quote');
    await expect(page.locator('oe-hero-island output')).toHaveText('$72');
    await expect(page.locator('[data-nojs-snapshot]')).toBeVisible();
    await expect(page.locator('.xray-tabs')).toBeHidden();
    await expect(page.locator('[data-xray-toggle]')).toBeHidden();
    await expect(page.locator('oe-quote-lane')).toContainText('Live configuration quote');
    await expect(page.locator('oe-lit-quote').locator('h3')).toContainText('Lit mirror lane');
    await page.getByRole('link', { name: '中文' }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('用浏览器原生能力');

    await page.goto('/core/components');
    await expect(page.getByRole('heading', { level: 1, name: 'Components' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Declare a component' })).toBeVisible();
    await page.getByRole('link', { name: '中文' }).click();
    await expect(page.getByRole('heading', { name: '声明组件' })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('docs search and docs language switch work with JavaScript', async ({ page }) => {
  await page.goto('/core/components');
  await page.getByRole('button', { name: 'Search docs' }).click();
  await page.getByRole('searchbox').fill('routing');
  await expect(page.locator('dialog li').first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('dialog')).not.toBeVisible();
  await page.getByRole('link', { name: '中文' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh');
  await expect(page.getByRole('heading', { name: '声明组件' })).toBeVisible();
});

test('saved dark preference is applied before first paint', async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('open-theme', 'dark');
    } catch {
      // Storage may be disabled in a test context.
    }
    const samples: { dark: boolean; background: string }[] = [];
    (globalThis as { __themeSamples?: typeof samples }).__themeSamples = samples;
    const record = () => {
      samples.push({
        dark: document.documentElement.classList.contains('dark'),
        background: getComputedStyle(document.body).backgroundColor,
      });
    };
    document.addEventListener('DOMContentLoaded', record);
    const tick = () => {
      record();
      if (samples.length < 5) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto('/');
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const samples = await page.evaluate(
    () =>
      (globalThis as { __themeSamples?: { dark: boolean; background: string }[] }).__themeSamples ??
      [],
  );
  expect(samples.length).toBeGreaterThan(0);
  expect(samples[0]!.dark).toBe(true);
  const background = samples[0]!.background;
  const oklch = /oklch\(([\d.]+)/.exec(background);
  const rgb = /rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/.exec(background);
  const dark = oklch
    ? Number(oklch[1]) < 0.35
    : rgb
      ? Number(rgb[1]) + Number(rgb[2]) + Number(rgb[3]) < 220
      : false;
  expect(dark, background).toBe(true);
  await expect(page.locator('[data-theme-toggle]')).toBeVisible();
});

test('search opens from the header and Cmd/Ctrl+K, closes on Escape and announces results', async ({
  page,
}) => {
  await page.goto('/core/components/');
  await page.keyboard.press('ControlOrMeta+k');
  const dialog = page.locator('dialog.oe-search-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('searchbox')).toBeFocused();
  await page.getByRole('searchbox').fill('routing');
  await expect(page.locator('dialog li').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.oe-search-status')).toContainText(/result/i);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Search docs' })).toBeFocused();
});

test('without JavaScript the search fallback is a real link and copy controls stay hidden', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  try {
    const page = await context.newPage();
    await page.goto('/core/components/');
    const fallback = page.locator('[data-search-fallback]');
    await expect(fallback).toBeVisible();
    await expect(fallback).toHaveAttribute('href', '/reference/element/');
    await expect(page.locator('[data-copy-target]')).toHaveCount(0);
    await expect(page.locator('.oe-code-copy')).toHaveCount(0);
    await expect(page.locator('.oe-doc-rail')).toBeVisible();
    await expect(page.locator('.oe-doc-rail a[href="#declare-a-component"]')).toBeVisible();
  } finally {
    await context.close();
  }
});

test('install command and source copy buttons work and the source toggle expands', async ({
  page,
  context,
  browserName,
}) => {
  // Chromium exposes the clipboard permission; Firefox/WebKit exercise the
  // selection-based fallback path in `copyText` instead.
  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  await page.goto('/');
  const copy = page.locator('[data-copy-target="home-install-command"]');
  await expect(copy).toBeVisible();
  await copy.click();
  await expect(copy).toHaveText('Copied');
  if (browserName === 'chromium') {
    const clipboard = await page.evaluate(() => navigator.clipboard.readText());
    expect(clipboard).toBe('npm create @openelement my-app');
  }
  const toggle = page.locator('[data-source-toggle="hero-source-view"]');
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(page.locator('#hero-source-view')).toHaveClass(/is-expanded/);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
});

test('docs rail highlights the current section and the mobile disclosures work', async ({
  page,
}) => {
  await page.goto('/core/components/');
  await page.evaluate(() => document.getElementById('vite')?.scrollIntoView({ block: 'start' }));
  await expect
    .poll(() => page.locator('.oe-doc-rail a[aria-current="location"]').textContent())
    .toContain('Vite');
  await page.setViewportSize({ width: 390, height: 844 });
  const browse = page.locator('.oe-mobile-nav');
  await expect(browse).toBeVisible();
  await browse.locator('summary').first().click();
  await expect(browse.locator('a[href="/core/components/"]')).toBeVisible();
  const rail = page.locator('.oe-rail-mobile');
  await expect(rail).toBeVisible();
  await rail.locator('summary').click();
  await expect(rail.locator('a[href="#vite"]')).toBeVisible();
});

test('reference filter narrows the symbol list and the mobile menu exposes the section nav', async ({
  page,
}) => {
  await page.goto('/reference/element/');
  const filter = page.locator('[data-ref-input]');
  await expect(filter).toBeVisible();
  await filter.fill('defineElement');
  await expect(page.locator('.oe-ref-item[data-symbol="defineelement"]')).toBeVisible();
  await expect(page.locator('.oe-ref-item[data-symbol="signal"]')).toBeHidden();
  await expect(page.locator('.oe-ref-status')).toContainText(/symbol/i);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.oe-menu-trigger').click();
  await expect(page.locator('.oe-menu-panel a[href="/reference/element/"]')).toBeVisible();
});

test('the system theme button follows the OS preference and the toggle overrides it', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.locator('[data-theme-system]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-theme-toggle]').click();
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await expect(page.locator('[data-theme-system]')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('[data-theme-system]').click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.locator('[data-theme-system]')).toHaveAttribute('aria-pressed', 'true');
});

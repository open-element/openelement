import { expectAccessible } from './axe.ts';
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { QUICKSTART_INSTALL_COMMAND as installCommand } from '../lib/quickstart.ts';
import root from '../../package.json' with { type: 'json' };

const locales = [
  {
    path: '/',
    heading: 'Build with the browser.',
    start: 'Start building',
    docs: 'Read the docs',
    hrefPrefix: '',
    count: 'Count:',
    countName: 'Increment count, currently 0',
    countNameNext: 'Increment count, currently 1',
    resetName: 'Reset',
    demoJump: 'Try the live counter',
    releaseNotes: 'release notes',
    copyName: 'Copy install command',
    sourceCopyName: 'Copy source (component)',
    sourceLabel: 'Component body',
    menuName: 'Navigation',
    mobileNavName: 'Mobile navigation',
  },
  {
    path: '/zh/',
    heading: '用浏览器原生能力 构建应用。',
    start: '开始构建',
    docs: '阅读文档',
    hrefPrefix: '/zh',
    count: '计数：',
    countName: '增加计数，当前 0',
    countNameNext: '增加计数，当前 1',
    resetName: '重置',
    demoJump: '试用计数器',
    releaseNotes: '发布说明',
    copyName: '复制安装命令',
    sourceCopyName: '复制源码（组件）',
    sourceLabel: '组件主体',
    menuName: '导航',
    mobileNavName: '移动端导航',
  },
] as const;

for (const locale of locales) {
  test(`${locale.path} renders the example and localized links without JavaScript`, async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      baseURL,
      javaScriptEnabled: false,
      viewport: { width: 390, height: 844 },
    });
    try {
      const page = await context.newPage();
      await page.goto(locale.path);
      const main = page.getByRole('main');
      await expect(main.getByRole('heading', { level: 1 })).toHaveText(locale.heading);
      await expect(main.locator('.home-command code')).toHaveText(installCommand);
      const requirements = main.locator('#home-install-requirements');
      await expect(requirements).toContainText(`Node.js ${root.engines.node.slice(2)}+`);
      await expect(requirements.getByRole('link')).toHaveAttribute(
        'href',
        `${locale.hrefPrefix}/guide/getting-started/`,
      );
      const source = await readFile(
        new URL('../app/components/open-counter.tsx', import.meta.url),
        'utf8',
      );
      // The hero prints the marked component-body excerpt, not the whole
      // module: the island stays the one owner of the demo source.
      const sampleStart = source.indexOf('// #home-sample:start');
      const sampleEnd = source.indexOf('// #home-sample:end');
      const sample = source
        .slice(sampleStart + '// #home-sample:start'.length, sampleEnd)
        .trim()
        .split('\n')
        .map((line) => line.trimEnd())
        .join('\n');
      const sourceRegion = main.getByRole('region', { name: locale.sourceLabel });
      const pre = sourceRegion.locator('pre');
      expect((await pre.textContent())?.trimEnd()).toBe(sample);
      await expect(main.locator('.home-source-toggle')).toBeHidden();
      await expect(pre).toHaveCSS('overflow-y', 'auto');
      await pre.scrollIntoViewIfNeeded();
      const lastLine = pre.locator('.line').last();
      await expect(lastLine).not.toBeInViewport();
      await pre.press('End');
      await expect(pre).toBeFocused();
      await expect(lastLine).toBeInViewport();
      // Without JavaScript, the server-rendered readout replaces the counter
      // and has no tab stop.
      await expect(main.locator('open-counter')).toBeHidden();
      await expect(main.locator('.home-counter-static')).toBeVisible();
      await expect(main.locator('.home-counter-static')).toHaveText(`${locale.count} 0`);
      await expect(page.getByRole('button', { name: locale.countName })).toHaveCount(0);
      await expect(main.getByRole('link', { name: locale.demoJump })).toBeHidden();
      // The search trigger, both theme controls and the layer strip are
      // JS-only surfaces; the SSR markup stays but is hidden without the
      // pre-paint `data-js` marker.
      await expect(page.locator('open-search button[part="trigger"]')).toBeHidden();
      await expect(page.locator('.oe-theme-controls')).toBeHidden();
      await expect(main.locator('.home-layers')).toBeHidden();
      // The native disclosure is the no-JS menu: no JS-owned aria-expanded is
      // left claiming "collapsed" while <details open> reports the real state.
      const menu = page.locator('details.oe-site-menu');
      await expect(menu.locator('summary')).not.toHaveAttribute('aria-expanded');
      await expect(menu.locator('summary')).toHaveAccessibleName(locale.menuName);
      await menu.locator('summary').click();
      await expect(menu).toHaveAttribute('open', '');
      await expect(
        page.getByRole('navigation', { name: locale.mobileNavName }).getByRole('link').first(),
      ).toBeVisible();
      // Copy controls are Lit T0 client-only islands (ssr: false): absent from
      // no-JS HTML so a static reader never sees a dead copy button.
      await expect(main.locator('.home-copy')).toHaveCount(0);
      // Static readers see neither a loading message nor an activation hint.
      await expect(main.locator('.home-demo-state')).toBeHidden();
      await expect(main.locator('.home-demo-server')).toBeVisible();
      await expect(main.locator('.home-demo-note .home-demo-loading')).toBeHidden();

      const docs = main.getByRole('link', { name: locale.docs, exact: true });
      await expect(docs).toHaveAttribute('href', `${locale.hrefPrefix}/docs/`);
      await expect(main.getByRole('link', { name: locale.releaseNotes })).toHaveAttribute(
        'href',
        'https://github.com/open-element/openelement/releases',
      );
      await expect(main.locator('.home-steps a').nth(1)).toHaveAttribute(
        'href',
        `${locale.hrefPrefix}/architecture/dsd/`,
      );

      const start = main.getByRole('link', { name: locale.start, exact: true });
      await start.click();
      await expect(page).toHaveURL(`${locale.hrefPrefix}/guide/getting-started/`);
    } finally {
      await context.close();
    }
  });

  test(`${locale.path} upgrades the server-rendered counter in place`, async ({ page }) => {
    await page.goto(locale.path);
    const counter = page.locator('open-counter');
    const button = counter.getByRole('button', { name: locale.countName });
    const reset = counter.getByRole('button', { name: locale.resetName });
    await expect(button).toBeVisible();
    await expect(reset).toBeDisabled();
    const original = await button.elementHandle();
    await button.scrollIntoViewIfNeeded();
    await expect.poll(() => counter.evaluate((host) => host.matches(':defined'))).toBe(true);
    await button.press('Space');
    const updated = counter.getByRole('button', { name: locale.countNameNext });
    await expect(updated).toBeVisible();
    expect(await updated.evaluate((button, original) => button === original, original)).toBe(true);
    await expect(reset).toBeEnabled();
    await reset.press('Space');
    await expect(button).toBeFocused();
    await expect(reset).toBeDisabled();
    const liveRegion = counter.locator('[aria-live="polite"]');
    await expect(liveRegion).toHaveText(`${locale.count} 0`);
    const liveBox = await liveRegion.boundingBox();
    expect(
      liveBox !== null && liveBox.width <= 1 && liveBox.height <= 1,
      'sr-only live region inside shadow root must stay visually hidden',
    ).toBe(true);
  });

  test(`${locale.path} takes phone visitors from the hero to the live counter`, async ({
    page,
    browserName,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(locale.path);
    const jump = page.getByRole('link', { name: locale.demoJump });
    const demo = page.locator('#home-live-demo');
    const increment = demo.getByRole('button', { name: locale.countName });
    await expect(jump).toBeInViewport();
    await expect(increment).toBeInViewport({ ratio: 1 });
    await jump.press('Enter');
    await expect(page).toHaveURL(`${locale.path}#home-live-demo`);
    await expect(demo).toBeFocused();
    // macOS WebKit uses Option+Tab to include page controls in traversal.
    await page.keyboard.press(
      browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab',
    );
    await expect(increment).toBeFocused();
    await expect(increment).toBeInViewport({ ratio: 1 });
  });

  test(`${locale.path} passes WCAG A and AA in the dark theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(locale.path);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(
      page.locator('.home-editor').getByRole('button', { name: locale.sourceCopyName }),
    ).toBeVisible();
    await expectAccessible(page, locale.path);
  });
}

test('larger text keeps mobile header actions within reach', async ({ page }) => {
  for (const path of ['/', '/zh/']) {
    await page.goto(path);
    await page.addStyleTag({ content: 'html { font-size: 125% !important }' });
    for (const width of [320, 390, 481]) {
      await page.setViewportSize({ width, height: 640 });
      await expect(async () => {
        const menu = await page.locator('.oe-menu-trigger').boundingBox();
        expect(menu).toBeTruthy();
        expect(menu!.x + menu!.width).toBeLessThanOrEqual(width);
        expect(menu!.width).toBeGreaterThanOrEqual(44);
        const brand = await page.locator('.oe-brand').boundingBox();
        expect(Math.abs(brand!.y - menu!.y)).toBeLessThan(12);
      }).toPass({ timeout: 3000 });
    }
  }
});

test('the hero sample never wraps and scrolls instead of breaking the page', async ({ page }) => {
  const defaultSize = await page.locator('html').evaluate((el) => getComputedStyle(el).fontSize);
  for (const width of [2560, 1920, 1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(page.locator('html')).toHaveCSS('font-size', defaultSize);
    const pre = page.locator('.page-home .home-source pre');
    await expect(pre).toBeVisible();
    await expect(pre).toHaveCSS('overflow-x', 'auto');
    await expect(pre).toHaveCSS('white-space', 'pre');
    const metrics = await pre.evaluate((pre) => ({
      pageWidth: document.documentElement.scrollWidth,
      codeWidth: pre.scrollWidth,
      codeClientWidth: pre.clientWidth,
      lineHeight: Number.parseFloat(getComputedStyle(pre).lineHeight),
      maxHeight: getComputedStyle(pre).maxHeight,
      padding: Number.parseFloat(getComputedStyle(pre).paddingTop),
    }));
    expect(metrics.pageWidth).toBe(width);
    expect(metrics.padding).toBeGreaterThan(0);
    if (width >= 1440) {
      const hero = await page.locator('.home-hero-grid').boundingBox();
      expect(hero!.width).toBeGreaterThan(width * 0.8);
      // Desktop has room for the ~72-column excerpt: no horizontal scroll.
      expect(metrics.codeWidth).toBe(metrics.codeClientWidth);
    } else if (width <= 390) {
      // Phone widths scroll the sample; the page itself must not widen.
      expect(metrics.codeWidth).toBeGreaterThan(metrics.codeClientWidth);
    }
    // The sample must end on a full line at every font size.
    const lines = width <= 640 ? 8 : 12;
    expect(Number.parseFloat(metrics.maxHeight)).toBeCloseTo(
      lines * metrics.lineHeight + metrics.padding,
      2,
    );
  }
});

test('Copy source writes just the sample code', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText(value: string) {
          document.documentElement.dataset.copiedHomeSource = value;
          return Promise.resolve();
        },
      },
    });
  });
  await page.goto('/');
  const code = (await page.locator('.home-source pre code').textContent())!.trimEnd();
  await page.getByRole('button', { name: 'Copy source (component)' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-copied-home-source', code);
});

test('the sample expands without a height cap and reaches its closing lines', async ({ page }) => {
  for (const width of [1440, 900, 768, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    const source = page.locator('.home-source');
    const pre = source.locator('pre');
    // The disclosure is an island control available at every width: bring it
    // near the viewport so the visible-hydration strategy upgrades it (no-JS
    // keeps the pre scrollable).
    await pre.scrollIntoViewIfNeeded();
    const toggle = page.getByRole('button', { name: 'View source' });
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(source).toHaveAttribute('data-source-expanded', 'true');
    const metrics = await pre.evaluate((el) => ({
      maxHeight: getComputedStyle(el).maxHeight,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      text: el.textContent ?? '',
    }));
    expect(metrics.maxHeight).toBe('none');
    expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.clientHeight + 1);
    expect(metrics.text.trimEnd()).toMatch(/\);\s*\}$/);
  }
});

test('a horizontally overflowing sample shows the fade and scroll cue', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const source = page.locator('.home-source');
  await source.scrollIntoViewIfNeeded();
  await expect(source).toHaveAttribute('data-source-overflow', '');
  await expect(source).not.toHaveAttribute('data-source-end', '');
  await expect
    .poll(() => source.locator('.home-source-cue').evaluate((el) => getComputedStyle(el).opacity))
    .toBe('1');
  await source.locator('pre').evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await expect(source).toHaveAttribute('data-source-end', '');
  await expect
    .poll(() => source.locator('.home-source-fade').evaluate((el) => getComputedStyle(el).opacity))
    .toBe('0');
});

test('the layer group is one tab stop, single-select and re-pressable', async ({ page }) => {
  await page.goto('/');
  const strip = page.locator('.home-layers');
  await expect(strip).toHaveAttribute('role', 'group');
  // Desktop readers see the fine-pointer instructions above the rows.
  await expect(strip.locator('.home-layer-hint-fine')).toHaveText(
    'Select a layer to highlight it.',
  );
  const all = strip.locator('.home-layer-all');
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  await expect(strip.locator('.home-layer[tabindex="0"]')).toHaveCount(1);

  const hydrate = strip.getByRole('button', { name: /island JavaScript/ });
  await hydrate.focus();
  await expect(hydrate).toHaveAttribute('aria-pressed', 'false');
  await hydrate.press('Enter');
  await expect(hydrate).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.home-region-hydrate')).toHaveCSS('outline-color', /rgb/);
  await expect(strip.locator('.home-layer[tabindex="0"]')).toHaveCount(1);

  // Pressing the active row again clears the selection.
  await hydrate.press('Enter');
  await expect(hydrate).toHaveAttribute('aria-pressed', 'false');
  await expect(all).toHaveAttribute('aria-pressed', 'true');
});

test('arrow keys rove the layer group and the hash is a shareable deep link', async ({ page }) => {
  await page.goto('/#layer=dsd');
  const strip = page.locator('.home-layers');
  const dsd = strip.getByRole('button', { name: /Declarative Shadow DOM/ });
  await expect(dsd).toHaveAttribute('aria-pressed', 'true');
  await expect(strip.locator('.home-layer-all')).toHaveAttribute('aria-pressed', 'false');

  await dsd.focus();
  await dsd.press('ArrowDown');
  await expect(strip.getByRole('button', { name: /island JavaScript/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page).toHaveURL(/#layer=hydrate$/);

  // Re-pressing the active probe clears the selection and drops the layer hash.
  await strip.getByRole('button', { name: /island JavaScript/ }).press('Enter');
  await expect(strip.locator('.home-layer-all')).toHaveAttribute('aria-pressed', 'true');
  await expect(page).not.toHaveURL(/#layer=/);
});

test('the counter shows pending activation and replays the first click in place', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 660 });
  const chunk = '**/island-open-counter-*.js';
  const requested = page.waitForRequest(chunk);
  const release = Promise.withResolvers<void>();
  await page.route(chunk, async (route) => {
    await release.promise;
    await route.continue();
  });
  const counter = page.locator('open-counter');
  const loading = page.getByText('Loading…', { exact: true });
  const recovery = page.getByText('Reload if it stalls', { exact: true });
  const live = page.getByText('Use + to count', { exact: true });
  const offset = () =>
    counter.evaluate(
      (host) =>
        host.getBoundingClientRect().top -
        host.closest('#home-live-demo')!.getBoundingClientRect().top,
    );
  let before: number;
  try {
    await page.goto('/', { waitUntil: 'commit' });
    await counter.scrollIntoViewIfNeeded();
    await requested;
    // WebKit can defer fonts.ready until the held counter module loads.
    await page.evaluate(async () => {
      for (const selector of ['.home-demo-label', '.home-demo-note']) {
        const label = document.querySelector(selector)!;
        const { fontWeight, fontSize, fontFamily } = getComputedStyle(label);
        const font = `${fontWeight} ${fontSize} ${fontFamily}`;
        await document.fonts.load(font, label.textContent ?? '');
      }
    });
    await expect(live).toBeHidden();
    before = await offset();
    await counter.getByRole('button', { name: 'Increment count, currently 0' }).click();
    await expect(loading).toBeVisible();
    await expect(loading).toBeInViewport();
    await expect(recovery).toBeVisible();
    await expect(recovery).toBeInViewport();
    await expect(counter.locator('[aria-live="polite"]')).toHaveText('Count: 0');
  } finally {
    release.resolve();
  }
  await expect.poll(() => counter.evaluate((host) => host.matches(':defined'))).toBe(true);
  await expect(counter.locator('[aria-live="polite"]')).toHaveText('Count: 1');
  await expect(loading).toBeHidden();
  await expect(recovery).toBeHidden();
  await expect(page.getByText('Rendered on the server', { exact: true })).toBeVisible();
  await expect(live).toBeVisible();
  expect(await offset()).toBeCloseTo(before, 0);
});

test('the hero labels the source version and the theme control is live on home', async ({
  page,
}) => {
  await page.goto('/');
  const version = await page.locator('.home-release-version').textContent();
  expect(version).toMatch(/^v\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.\d+)?$/);
  await expect(page.locator('.home-release')).toContainText('Prerelease');
  await expect(page.locator('[data-release-status]')).toContainText('APIs may change before 1.0');
  await expect(page.locator('.home-window-stamp')).not.toContainText('alpha.');
  await expect(page.locator('open-theme-toggle')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Toggle theme' })).toBeVisible();

  await page.goto('/guide/getting-started/');
  await expect(page.getByRole('button', { name: 'Toggle theme' })).toBeVisible();
});

test('the homepage heterogeneous showcase enhances the quote form and renders Web Awesome DSD', async ({
  page,
}) => {
  await page.goto('/');
  const showcase = page.locator('#home-heterogeneous-demo');
  await showcase.scrollIntoViewIfNeeded();
  const seats = showcase.locator('#home-quote-seats');
  const total = showcase.locator('[data-quote-total]');
  await expect(total).toHaveText('$87');
  await expect
    .poll(() => showcase.locator('open-quote-preview').evaluate((host) => host.matches(':defined')))
    .toBe(true);
  await seats.fill('5');
  await expect(total).toHaveText('$145');
  await showcase.locator('.home-quote-submit').click();
  await expect(showcase.locator('[data-quote-status]')).toContainText('$145');

  const waCallout = showcase.locator('wa-callout');
  await expect(waCallout).toBeVisible();
  const hasShadowLink = await waCallout.evaluate((el) =>
    Boolean(el.shadowRoot?.querySelector('link[rel="stylesheet"][href="/wa-callout.css"]')),
  );
  expect(hasShadowLink).toBe(true);
});

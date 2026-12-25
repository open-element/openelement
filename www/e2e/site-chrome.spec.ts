/**
 * E2E: Site chrome — docs sidebar and footer (#1317, B2 closure).
 *
 * The compiled-shell refactor (7bbef34b, ADR-0143) dropped the docs sidebar
 * and reduced the footer to a bare strip, and the public-route suite missed it
 * because it only asserted main-landmark+h1 per route. This suite codifies the
 * restored chrome per layout class with semantic assertions — landmarks,
 * navigation roles, aria-current, and link targets. No pixel baselines are
 * maintained for the Site; this suite is the visual contract that runs.
 *
 * Layout classes under test:
 *   - reading layouts (/guide/*, /architecture/*): global section sidebar
 *     consuming the generated navSections, plus the full footer
 *   - home and Blog: full-width main content and complete footer
 *   - zh locale: localized sidebar targets and bilingual footer columns
 *   - mobile viewport: sidebar collapses into a native details disclosure
 */

import { expect, test } from '@playwright/test';

const DESKTOP = { width: 1280, height: 900 };
const MOBILE = { width: 390, height: 844 };

const FOOTER_COLUMNS_EN = ['Docs', 'Project'] as const;
const FOOTER_COLUMNS_ZH = ['文档', '项目'] as const;

test.describe('Site chrome: docs sidebar', () => {
  test('guide pages render the global section sidebar with the active page marked', async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/guide/getting-started/');
    await page.waitForLoadState('networkidle');

    const sidebar = page.getByRole('navigation', { name: 'Documentation navigation' });
    await expect(sidebar).toBeVisible();
    await expect(
      page
        .getByRole('navigation', { name: 'Primary navigation' })
        .getByRole('link', { name: 'Docs' }),
    ).toHaveAttribute('aria-current', 'location');

    // Section headings come from the generated navSections tree.
    await expect(sidebar.getByText('ROUTER', { exact: true })).toBeVisible();
    await expect(sidebar.getByText('START', { exact: true })).toBeVisible();
    await expect(sidebar.getByText('ELEMENT', { exact: true })).toBeVisible();
    await expect(sidebar.getByText('OROS & LIT', { exact: true })).toBeVisible();

    // The current page is marked exactly once, on its own link.
    const current = sidebar.getByRole('link', { name: 'Getting Started' });
    await expect(current).toHaveAttribute('aria-current', 'page');
    await expect(sidebar.locator('[aria-current="page"]')).toHaveCount(1);

    // Sidebar link targets are real in-site routes (or explicit externals).
    const hrefs = await sidebar
      .getByRole('link')
      .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
    expect(hrefs.length).toBeGreaterThan(5);
    for (const href of hrefs) {
      expect(href.startsWith('/') || href.startsWith('https://')).toBe(true);
    }
    // Spot-resolve one sidebar target end to end.
    await sidebar.getByRole('link', { name: 'Route handlers' }).click();
    await page.waitForURL(/\/guide\/api\/?$/);
    await expect(page.getByRole('main').first()).toBeVisible();
  });

  test('architecture pages show the complete global sidebar', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/architecture/dsd/');
    await page.waitForLoadState('networkidle');

    const sidebar = page.getByRole('navigation', { name: 'Documentation navigation' });
    await expect(sidebar).toBeVisible();
    await expect(sidebar.getByText('START', { exact: true })).toBeVisible();
    await expect(sidebar.getByText('ELEMENT', { exact: true })).toBeVisible();
    await expect(sidebar.getByText('REFERENCE', { exact: true })).toBeVisible();
    await expect(sidebar.getByRole('link', { name: 'DSD Rendering' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    // Global navigation keeps the guide links available from every page.
    await expect(sidebar.getByRole('link', { name: 'Getting Started' })).toBeVisible();
  });

  for (const path of ['/', '/zh', '/zh/']) {
    test(`${path} keeps the homepage free of documentation chrome on desktop and mobile`, async ({
      page,
    }) => {
      await page.setViewportSize(DESKTOP);
      const response = await page.goto(path);
      expect(response?.ok()).toBe(true);
      await expect(page.locator('#home-title')).toBeVisible();
      await expect(page.locator('.oe-content-frame > nav')).toBeHidden();

      await page.setViewportSize(MOBILE);
      await expect(page.locator('#main-content > details')).toBeHidden();
    });
  }

  test('zh guide pages localize the sidebar landmark, labels, and link targets', async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/zh/guide/getting-started/');
    await page.waitForLoadState('networkidle');

    const sidebar = page.getByRole('navigation', { name: '文档导航' });
    await expect(sidebar).toBeVisible();
    // Sidebar labels follow the zh content titles (快速开始 / 路由处理器).
    // Integration review: confirm final zh nav copy with the content agent.
    const current = sidebar.getByRole('link', { name: '快速开始' });
    await expect(current).toHaveAttribute('href', '/zh/guide/getting-started/');
    await expect(current).toHaveAttribute('aria-current', 'page');
    await expect(sidebar.getByRole('link', { name: '路由处理器' })).toHaveAttribute(
      'href',
      '/zh/guide/api/',
    );
    await expect(sidebar.getByRole('link', { name: 'Getting Started' })).toHaveCount(0);
  });

  test('mobile reading layouts expose the sidebar through a native disclosure', async ({
    page,
  }) => {
    await page.setViewportSize(MOBILE);
    await page.goto('/guide/getting-started/');
    await page.waitForLoadState('networkidle');

    // The desktop sidebar is out of the accessibility tree at mobile width; the
    // section navigation lives behind a details/summary disclosure instead.
    const disclosure = page.locator('#main-content > details');
    await expect(disclosure.locator('summary')).toHaveText('Browse documentation');
    await expect(disclosure).toBeVisible();
    await expect(disclosure).not.toHaveAttribute('open', '');
    await disclosure.locator('summary').click();
    await expect(disclosure).toHaveAttribute('open', '');
    const panel = page.getByRole('navigation', { name: 'Documentation navigation' });
    await expect(panel.getByRole('link', { name: 'Getting Started' })).toBeVisible();
    await expect(panel.getByRole('link', { name: 'Route handlers' })).toHaveAttribute(
      'href',
      '/guide/api/',
    );
  });
});

test.describe('Site chrome: the header always offers one navigation affordance', () => {
  // Primary links stay visible down to 900px, where the mobile disclosure takes over.
  const TIERS = [
    { width: 880, affordance: 'mobile' },
    { width: 899, affordance: 'mobile' },
    { width: 900, affordance: 'desktop' },
    { width: 960, affordance: 'desktop' },
    { width: 1024, affordance: 'desktop' },
  ] as const;

  for (const tier of TIERS) {
    test(`at ${tier.width}px the header navigates through the ${tier.affordance} affordance`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: tier.width, height: 900 });
      await page.goto('/');
      await page.waitForLoadState('networkidle');

      const pill = page.getByRole('navigation', { name: 'Primary navigation' });
      const summary = page.locator('app-layout header summary').first();
      const mobileNav = page.getByRole('navigation', { name: 'Mobile navigation' });

      if (tier.affordance === 'mobile') {
        await expect(summary, 'the disclosure is the affordance here').toBeVisible();
        await expect(pill, 'the desktop pill is not offered').toBeHidden();

        // A real keyboard path: focus the disclosure and open it with Enter.
        await summary.focus();
        await page.keyboard.press('Enter');
        await expect(summary.locator('xpath=..')).toHaveAttribute('open', '');
        const target = mobileNav.getByRole('link', { name: 'Docs' });
        await expect(target, 'the disclosure carries the primary links').toBeVisible();
        await target.focus();
        await page.keyboard.press('Enter');
        await expect.poll(() => new URL(page.url()).pathname, { timeout: 10_000 }).toBe('/docs/');
        return;
      }

      await expect(pill, 'the pill is the affordance here').toBeVisible();
      await expect(summary, 'the mobile disclosure is gone').toBeHidden();

      // The pill's links are reachable by keyboard and they navigate.
      const target = pill.getByRole('link', { name: 'Docs' });
      await target.focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => new URL(page.url()).pathname, { timeout: 10_000 }).toBe('/docs/');
    });
  }
});

test.describe('Site chrome: Blog navigation', () => {
  for (const { prefix, docs, blog } of [
    { prefix: '', docs: 'Docs', blog: 'Blog' },
    { prefix: '/zh', docs: '文档', blog: '博客' },
  ]) {
    test(`${prefix || '/'} marks Blog on its index and articles in both headers`, async ({
      page,
    }) => {
      for (const { path, current } of [
        { path: '/blog/', current: 'page' },
        { path: '/blog/a-clearer-open-element-site/', current: 'location' },
      ]) {
        await page.setViewportSize(DESKTOP);
        const response = await page.goto(`${prefix}${path}`);
        expect(response?.ok()).toBe(true);
        await expect(page.locator('.oe-content-frame > nav')).toBeHidden();

        const header = page.getByRole('banner');
        const desktopNav = header.getByRole('navigation', { name: /Primary navigation|主导航/ });
        await expect(desktopNav.getByRole('link')).toHaveText([docs, blog]);
        await expect(desktopNav.getByRole('link', { name: blog })).toHaveAttribute(
          'aria-current',
          current,
        );
        await expect(desktopNav.locator('[aria-current]')).toHaveCount(1);

        await page.setViewportSize(MOBILE);
        await expect(page.locator('#main-content > details')).toBeHidden();
        await header.locator('summary').click();
        const mobileNav = header.getByRole('navigation', { name: /Mobile navigation|移动端导航/ });
        await expect(mobileNav.getByRole('link')).toHaveText([docs, blog]);
        await expect(mobileNav.getByRole('link', { name: blog })).toHaveAttribute(
          'aria-current',
          current,
        );
        await expect(mobileNav.locator('[aria-current]')).toHaveCount(1);
      }
    });
  }
});

test.describe('Site chrome: footer', () => {
  for (const route of ['/', '/guide/getting-started/', '/architecture/dsd/']) {
    test(`footer on ${route} exposes Docs, Project, and a single license link`, async ({
      page,
    }) => {
      await page.setViewportSize(DESKTOP);
      await page.goto(route);
      await page.waitForLoadState('networkidle');

      const footer = page.getByRole('contentinfo');
      await expect(footer).toHaveCount(1);
      await expect(footer.getByRole('navigation')).toHaveCount(2);
      for (const column of FOOTER_COLUMNS_EN) {
        await expect(footer.getByRole('navigation', { name: column })).toBeVisible();
      }
      await expect(
        footer
          .getByRole('navigation', { name: 'Docs' })
          .getByRole('link', { name: 'Getting Started' }),
      ).toHaveAttribute('href', '/guide/getting-started/');
      await expect(
        footer
          .getByRole('navigation', { name: 'Docs' })
          .getByRole('link', { name: 'API Reference' }),
      ).toHaveAttribute('href', '/reference/');
      await expect(
        footer
          .getByRole('navigation', { name: 'Docs' })
          .getByRole('link', { name: 'Documentation' }),
      ).toHaveAttribute('href', '/docs/');
      await expect(
        footer.getByRole('navigation', { name: 'Project' }).getByRole('link', { name: 'Blog' }),
      ).toHaveAttribute('href', '/blog/');
      const license = footer.getByRole('link', { name: 'MIT License', exact: true });
      await expect(license).toHaveCount(1);
      await expect(license).toHaveAttribute(
        'href',
        'https://github.com/open-element/openelement/blob/main/LICENSE',
      );
      await expect(license.locator('..')).toContainText('© 2026 openElement');
    });
  }

  test('zh pages render the footer bilingually with localized targets', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/zh/guide/getting-started/');
    await page.waitForLoadState('networkidle');

    const footer = page.getByRole('contentinfo');
    await expect(footer.getByRole('navigation')).toHaveCount(2);
    for (const column of FOOTER_COLUMNS_ZH) {
      await expect(footer.getByRole('navigation', { name: column })).toBeVisible();
    }
    await expect(
      footer.getByRole('navigation', { name: '文档' }).getByRole('link', { name: '快速开始' }),
    ).toHaveAttribute('href', '/zh/guide/getting-started/');
    await expect(
      footer.getByRole('navigation', { name: '项目' }).getByRole('link', { name: '路线图' }),
    ).toHaveAttribute('href', '/zh/roadmap/');
    await expect(
      footer.getByRole('navigation', { name: '项目' }).getByRole('link', { name: '参与贡献' }),
    ).toHaveAttribute('href', '/zh/contributing/');
    await expect(footer.getByRole('link', { name: 'MIT 许可证', exact: true })).toHaveCount(1);
  });

  test('mobile viewports keep the full footer chrome', async ({ page }) => {
    await page.setViewportSize(MOBILE);
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const footer = page.getByRole('contentinfo');
    await expect(footer).toBeVisible();
    for (const column of FOOTER_COLUMNS_EN) {
      await expect(footer.getByRole('navigation', { name: column })).toBeVisible();
    }
  });
});

test.describe('Site chrome: skip link and language switcher', () => {
  // Integration review: the skip link and the header language switcher land
  // with the parallel app-layout header work; selectors here pin the
  // contract (href targets), not the final visible copy.
  for (const route of ['/', '/guide/getting-started/', '/zh/guide/getting-started/']) {
    test(`skip link on ${route} targets #main-content`, async ({ page }) => {
      await page.goto(route);
      await page.waitForLoadState('networkidle');

      const skip = page.locator('a[href="#main-content"]').first();
      await expect(skip).toBeAttached();
      // The href is meaningless without its anchor target.
      await expect(page.locator('#main-content')).toHaveCount(1);
    });
  }

  test('zh pages link to the English twin from the header switcher', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/zh/guide/getting-started/');
    await page.waitForLoadState('networkidle');

    const banner = page.getByRole('banner');
    await expect(banner.locator('a[href="/guide/getting-started/"]')).toHaveCount(1);
  });

  test('en pages link to the zh twin from the header switcher', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/guide/getting-started/');
    await page.waitForLoadState('networkidle');

    const banner = page.getByRole('banner');
    await expect(banner.locator('a[href="/zh/guide/getting-started/"]')).toHaveCount(1);
  });
});

test.describe('Site chrome: header repository link', () => {
  const REPOSITORY = 'https://github.com/open-element/openelement';

  test('the header exposes one labeled repository link beside the theme toggle', async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/guide/getting-started/');
    await page.waitForLoadState('networkidle');

    const banner = page.getByRole('banner');
    const link = banner.getByRole('link', { name: 'GitHub repository' });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', REPOSITORY);
    // External target: new tab plus the rel that strips the opener handle.
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
    // Icon-only control: the accessible name must come from aria-label, and
    // the mark itself must stay out of the accessibility tree.
    await expect(link.locator('svg[aria-hidden="true"]')).toHaveCount(1);
    // The header carries exactly one repository link.
    await expect(banner.locator(`a[href="${REPOSITORY}"]`)).toHaveCount(1);
  });

  test('zh pages localize the repository link label', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/zh/guide/getting-started/');
    await page.waitForLoadState('networkidle');

    const banner = page.getByRole('banner');
    const link = banner.getByRole('link', { name: 'GitHub 仓库（在新标签页打开）' });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', REPOSITORY);
  });

  test('mobile viewports keep the repository link in the header cluster', async ({ page }) => {
    await page.setViewportSize(MOBILE);
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    await expect(
      page.getByRole('banner').getByRole('link', { name: 'GitHub repository' }),
    ).toBeVisible();
  });
});

test.describe('Site chrome: reading rail scrollspy', () => {
  test('the mobile outline precedes the body and lands section links below the header', async ({
    page,
  }) => {
    await page.setViewportSize(MOBILE);
    for (const { path, fragment } of [
      { path: '/guide/getting-started/', fragment: '#verify' },
      { path: '/zh/reference/', fragment: '#api-reference' },
    ]) {
      await page.goto(path);
      const disclosure = page.locator('open-reading-shell .rail details');
      const target = page.locator(fragment);
      const outline = disclosure.locator('summary');
      await expect(outline).toBeVisible();
      expect((await outline.boundingBox())!.y).toBeLessThan((await target.boundingBox())!.y);
      await outline.click();
      await disclosure.locator(`a[href="${fragment}"]`).click();
      await expect(page).toHaveURL(new RegExp(`${fragment}$`));
      await expect(target).toBeInViewport();
      const header = await page.getByRole('banner').boundingBox();
      await expect
        .poll(async () => (await target.boundingBox())!.y)
        .toBeGreaterThanOrEqual(header!.y + header!.height);
    }
  });

  test('tracks rail fragment links and Back navigation', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/guide/getting-started/');
    const desktop = page.locator('open-page-rail nav').first();
    const current = desktop.locator('a[aria-current="location"]');
    await expect(current).toHaveAttribute('href', '#start');

    await desktop.locator('a[href="#install"]').click();
    await expect(page).toHaveURL(/#install$/);
    await expect(current).toHaveAttribute('href', '#install');

    const last = desktop.locator('a[href="#using-element-as-a-library"]');
    await last.click();
    await expect(page).toHaveURL(/#using-element-as-a-library$/);
    await expect(current).toHaveAttribute('href', '#using-element-as-a-library');

    await page.goBack();
    await expect(current).toHaveAttribute('href', '#install');
    await page.goBack();
    await expect(current).toHaveAttribute('href', '#start');
  });

  test('ignores an observer notification queued before disconnect and reconnect', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const scope = window as Window & {
        railObserverCallbacks?: Array<(target: Element) => void>;
      };
      const callbacks: Array<(target: Element) => void> = [];
      scope.railObserverCallbacks = callbacks;
      globalThis.IntersectionObserver = class extends IntersectionObserver {
        constructor(notify: IntersectionObserverCallback, options?: IntersectionObserverInit) {
          super(notify, options);
          if (options?.rootMargin === '-15% 0px -70% 0px') {
            callbacks.push((target) => {
              notify([{ target, isIntersecting: true } as IntersectionObserverEntry], this);
            });
          }
        }
      };
    });
    await page.setViewportSize(DESKTOP);
    await page.goto('/guide/getting-started/');
    const rail = page.locator('open-page-rail');
    const current = rail.locator('nav').first().locator('a[aria-current="location"]');
    await expect(current).toHaveAttribute('href', '#start');

    const result = await rail.evaluate(async (host) => {
      const callbacks = (
        window as Window & {
          railObserverCallbacks?: Array<(target: Element) => void>;
        }
      ).railObserverCallbacks;
      const stale = callbacks?.[0];
      if (!callbacks || !stale) throw new Error('The rail observer was not installed');
      const target = document.getElementById('install')!;
      const root = host.shadowRoot ?? host;
      const anchor = root.querySelector('a[href="#start"]');
      const parent = host.parentNode!;
      const next = host.nextSibling;

      host.remove();
      stale(target);
      const detachedMarks = root.querySelectorAll('[aria-current]').length;
      parent.insertBefore(host, next);
      await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 0));
      stale(target);
      return {
        detachedMarks,
        installedObservers: callbacks.length,
        retained: (host.shadowRoot ?? host).querySelector('a[href="#start"]') === anchor,
      };
    });
    expect(result).toEqual({ detachedMarks: 0, installedObservers: 2, retained: true });
    await expect(current).toHaveAttribute('href', '#start');
  });

  test('marks Overview at rest and follows the scroll', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/guide/getting-started/');
    await page.waitForLoadState('networkidle');

    // open-page-rail renders the same links twice (the desktop outline nav
    // and the nav inside the mobile details) and markCurrent marks both
    // copies, so every assertion here is scoped to the desktop outline —
    // the first nav in the component.
    const rail = page.locator('open-reading-shell[rail] open-page-rail');
    const desktop = rail.locator('nav').first();
    await expect(desktop).toBeVisible();

    // At rest the first rail link (#start / Overview) must already be
    // current. Without the install-time seed nothing was marked until the
    // observer fired, and #start never enters the -15%/-70% band.
    const overview = desktop.locator('a[href="#start"]');
    await expect(overview).toHaveAttribute('aria-current', 'location');
    await expect(desktop.locator('[aria-current="location"]')).toHaveCount(1);

    // The observer still drives updates: park the next heading inside the
    // band (15%-30% of viewport height) and the mark must move exclusively.
    // DOM-level outline contract: every rail target must resolve through
    // document.getElementById to the real heading the anchor names.
    const unresolved = await page.evaluate(() =>
      [...document.querySelectorAll('open-page-rail div > nav a[href^="#"]')]
        .map((a) => a.getAttribute('href')!.slice(1))
        .filter((id) => document.getElementById(id) === null),
    );
    expect(unresolved).toEqual([]);

    const second = desktop.locator('a[href^="#"]').nth(1);
    const href = (await second.getAttribute('href'))!;
    await page.evaluate((selector) => {
      const el = document.querySelector(selector);
      if (!el) throw new Error(`missing scrollspy target ${selector}`);
      const top = el.getBoundingClientRect().top + globalThis.scrollY;
      globalThis.scrollTo(0, top - globalThis.innerHeight * 0.2);
    }, href);
    await expect(second).toHaveAttribute('aria-current', 'location');
    await expect(overview).not.toHaveAttribute('aria-current', 'location');
    await expect(desktop.locator('[aria-current="location"]')).toHaveCount(1);
  });
});

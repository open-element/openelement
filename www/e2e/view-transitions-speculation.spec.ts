/**
 * E2E: View Transitions & Speculation Rules
 *
 * Verifies the SSG post-processing pipeline's declarations in the built HTML:
 * the cross-document View Transition opt-in (the `@view-transition` at-rule,
 * CSS View Transitions Level 2) and the Speculation Rules delivery path.
 *
 * Core SSG output contract — critical to validate in e2e.
 *
 * Two facts are kept apart, because only one of them is the product's: the
 * built document CARRIES the opt-in (true in every engine — it is what the
 * pipeline emits), and a given engine PARSES it and then actually performs a
 * cross-document transition (a platform capability, measured where it exists).
 * An engine without the at-rule ignores it, exactly as it ignored the legacy
 * meta tag, so the unsupported rows record N/A and assert that degradation
 * instead of asserting around it.
 */

import { expect, test } from '@playwright/test';

const OPT_IN_MARKER = '@view-transition { navigation: auto; }';
const OPT_IN_LINK = 'head link[rel="stylesheet"][href*="/assets/open-view-transition-"]';

test.describe('View Transitions', () => {
  const pages = ['/', '/guide/getting-started/', '/architecture/', '/changelog/'];

  for (const path of pages) {
    test(`"${path}" carries the cross-document opt-in exactly once`, async ({ page }) => {
      // `goto` waits for `load`; the declaration is part of the parsed head,
      // so `networkidle` would only add a race with the page's own background
      // requests (search index, counters) and never change the answer.
      await page.goto(path);

      const link = page.locator(OPT_IN_LINK);
      await expect(link).toHaveCount(1);
      expect(await page.locator('head').innerHTML()).not.toContain(OPT_IN_MARKER);
      await expect(page.locator('meta[name="view-transition"]')).toHaveCount(0);
    });
  }

  test('the engine parses the opt-in where it has the at-rule', async ({ page }, testInfo) => {
    await page.goto('/');

    const href = await page.locator(OPT_IN_LINK).getAttribute('href');
    const response = await page.request.get(new URL(href!, page.url()).href);
    expect(response.ok()).toBe(true);
    expect(response.headers()['content-type']).toContain('text/css');
    expect(await response.text()).toContain(OPT_IN_MARKER);

    const observed = await page.evaluate((marker) => {
      const parsed: string[] = [];
      for (const sheet of document.styleSheets) {
        let rules: CSSRuleList;
        try {
          rules = sheet.cssRules;
        } catch {
          continue;
        }
        for (const rule of rules) {
          if (rule.cssText.includes(marker)) parsed.push(rule.cssText);
        }
      }
      // A rule the engine cannot parse is dropped from `cssRules` entirely,
      // which is exactly how an unsupported engine shows the at-rule.
      return parsed;
    }, OPT_IN_MARKER);
    testInfo.annotations.push({
      type: 'cross-document view transitions',
      description: `parsedRules=${observed.length}`,
    });
    if (observed.length === 0) {
      testInfo.annotations.push({
        type: 'N/A',
        description:
          'this engine has no `@view-transition` at-rule; the parsed-rule row is not measured on it (the declaration is ignored, which is the intended degradation)',
      });
      return;
    }
    expect(observed.join(' '), 'the parsed rule is the navigation opt-in').toContain(
      'navigation: auto',
    );
  });

  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    test(`cross-document navigation honors motion preference ${reducedMotion}`, async ({
      page,
    }, testInfo) => {
      // `pagereveal` exposes a ViewTransition on the destination document when
      // the navigation animates. Set the listener before any document script.
      //
      // A download-free native anchor bypasses client-side navigation and
      // exercises a same-origin cross-document navigation.
      await page.emulateMedia({ reducedMotion });
      await page.addInitScript(() => {
        (window as unknown as { __reveal: number }).__reveal = 0;
        window.addEventListener('pagereveal', (event) => {
          if ((event as Event & { viewTransition?: unknown }).viewTransition) {
            (window as unknown as { __reveal: number }).__reveal += 1;
          }
        });
      });
      await page.goto('/roadmap/');
      await page.evaluate(() => {
        const link = document.createElement('a');
        link.href = '/';
        link.textContent = 'Navigate';
        link.setAttribute('data-native-transition-test', '');
        link.setAttribute('target', '_self');
        link.addEventListener('click', (event) => event.stopPropagation());
        document.body.append(link);
      });
      await Promise.all([
        page.waitForURL((url) => url.pathname === '/'),
        page.locator('[data-native-transition-test]').click(),
      ]);
      await page.waitForLoadState('load');

      const observed = await page.evaluate((marker) => {
        // The prerequisite for the CROSS-DOCUMENT row is the at-rule, not the
        // same-document `ViewTransition` interface: an engine can ship
        // `startViewTransition` for a single document and still have no
        // `@view-transition` for navigations between them (Firefox does exactly
        // that today). Probing the interface would have counted that engine as
        // capable and then failed it for the engine's own limitation.
        let atRule = false;
        for (const sheet of document.styleSheets) {
          let rules: CSSRuleList;
          try {
            rules = sheet.cssRules;
          } catch {
            continue;
          }
          for (const rule of rules) if (rule.cssText.includes(marker)) atRule = true;
        }
        return {
          atRule,
          revealApi:
            typeof PageRevealEvent !== 'undefined' && 'viewTransition' in PageRevealEvent.prototype,
          reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
          sameDocument:
            typeof (window as unknown as { ViewTransition?: unknown }).ViewTransition ===
            'function',
          revealed: (window as unknown as { __reveal: number }).__reveal,
          path: location.pathname,
        };
      }, OPT_IN_MARKER);
      testInfo.annotations.push({
        type: 'cross-document view transitions',
        description: `atRule=${observed.atRule} revealApi=${observed.revealApi} sameDocumentApi=${observed.sameDocument} pagereveal=${observed.revealed} at=${observed.path}`,
      });
      expect(observed.reducedMotion).toBe(reducedMotion === 'reduce');
      if (!observed.atRule || !observed.revealApi) {
        testInfo.annotations.push({
          type: 'N/A',
          description:
            'this engine lacks the at-rule or the PageReveal transition API; the native transition row is not measured on it',
        });
        expect(observed.revealed, 'an engine without the at-rule fires no reveal').toBe(0);
        return;
      }
      expect(observed.path, 'the navigation landed on the destination document').toBe('/');
      expect(observed.revealed, 'an opted-in navigation animates only with motion enabled').toBe(
        reducedMotion === 'reduce' ? 0 : 1,
      );
    });
  }
});

for (const path of ['/', '/guide/getting-started/', '/zh/']) {
  test(`one speculation rule set for ${path}`, async ({ page, request }) => {
    const resource = await request.get('/speculation-rules.json');
    expect(resource.status()).toBe(200);
    await page.goto(path);
    await expect(page.locator('script[type="speculationrules"]')).toHaveCount(0);
    const rules = JSON.parse(await resource.text());
    const patterns = [...rules.prefetch, ...rules.prerender]
      .flatMap((rule) => rule.where?.href_matches ?? [])
      .map((pattern) => new URLPattern(pattern, page.url()));
    const docs = path === '/zh/' ? '/zh/docs/' : '/docs/';
    const link = await page.locator(`a[href="${docs}"]`).first().getAttribute('href');
    expect(patterns.some((pattern) => pattern.test(new URL(link!, page.url()).href))).toBe(true);
    expect(patterns.some((pattern) => pattern.test(new URL('/404', page.url()).href))).toBe(false);
    expect(rules.prerender).toContainEqual({ source: 'list', urls: ['/'], eagerness: 'moderate' });
  });
}

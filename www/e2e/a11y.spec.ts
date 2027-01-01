import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const ledger = JSON.parse(
  readFileSync(fileURLToPath(new URL('../dist-public/oe-ledger.json', import.meta.url)), 'utf8'),
) as { pages: { path: string }[] };

async function violations(page: Page) {
  await page.evaluate(axeSource + '\n;globalThis.axe = globalThis.axe || axe;');
  return page.evaluate(async () => {
    const axe = (
      globalThis as unknown as {
        axe?: {
          run: (context: Document) => Promise<{
            violations: {
              id: string;
              impact: string | null;
              help: string;
              nodes: { target: unknown[]; html: string; failureSummary?: string }[];
            }[];
          }>;
        };
      }
    ).axe;
    if (!axe) throw new Error('axe was not injected');
    const result = await axe.run(document);
    return result.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      nodes: violation.nodes.map((node) => ({
        target: node.target,
        html: node.html.slice(0, 260),
        failureSummary: node.failureSummary,
      })),
    }));
  });
}

test('representative page templates and interactive states have zero axe violations', async ({
  page,
}) => {
  const routes = [
    '/',
    '/docs/',
    '/core/components/',
    '/reference/',
    '/reference/element/',
    '/reference/router/',
    '/errors/',
    '/guides/compare/',
    '/guides/faq/',
    '/blog/',
    '/blog/why-build-a-new-web-components-framework/',
    '/changelog/',
    '/contributing/',
    '/roadmap/',
    '/guides/styling/',
    '/guides/security/',
    '/guides/forms/',
    '/404.html',
    '/zh/',
    '/zh/docs/',
    '/zh/core/components/',
    '/zh/reference/element/',
    '/zh/errors/',
    '/zh/guides/compare/',
    '/zh/guides/faq/',
    '/zh/guides/styling/',
  ];
  for (const route of routes) {
    await page.goto(route);
    expect(await violations(page), route).toEqual([]);
  }

  await page.goto('/core/components/');
  await page.getByRole('button', { name: /^Search docs/ }).click();
  await page.getByRole('searchbox').fill('routing');
  await expect(page.locator('dialog li').first()).toBeVisible({ timeout: 30_000 });
  expect(await violations(page), 'search dialog open with results').toEqual([]);
  await page.keyboard.press('Escape');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/core/components/');
  await page.locator('.oe-menu-trigger').click();
  expect(await violations(page), 'mobile menu open').toEqual([]);
});

test('homepage hero scaffolder and inspector states have zero axe violations', async ({ page }) => {
  await page.goto('/');
  expect(await violations(page), 'hero initial').toEqual([]);
  const hero = page.locator('oe-hero-island');
  await hero.locator('#hero-project').fill('Invalid Name!');
  await expect(hero.locator('#hero-project-error')).toBeVisible();
  expect(await violations(page), 'hero invalid name').toEqual([]);
  await hero.locator('button[value="http"]').click();
  await hero.locator('button[value="pnpm"]').click();
  await hero.locator('#hero-project').fill('docs-site');
  await expect(hero.locator('#hero-project-error')).toHaveCount(0);
  expect(await violations(page), 'hero valid http pnpm').toEqual([]);
  await expect(page.getByRole('group', { name: 'Rendering layers' })).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(4);
  for (const tab of ['ssr', 'dsd', 'js', 'source']) {
    await page.locator(`label[for="xray-tab-${tab}"]`).click();
    expect(await violations(page), `inspector ${tab}`).toEqual([]);
  }
  const snapshotToggle = page.locator('label[for="xray-snapshot-toggle"]');
  await snapshotToggle.click();
  await expect(page.locator('#xray-snapshot-toggle')).toBeChecked();
  await expect(page.locator('[data-nojs-snapshot]')).toBeVisible();
  expect(await violations(page), 'no-js snapshot open').toEqual([]);
  await snapshotToggle.click();
  await expect(page.locator('#xray-snapshot-toggle')).not.toBeChecked();
  await page.goto('/zh/');
  expect(await violations(page), 'zh hero').toEqual([]);
  await page.locator('oe-hero-island #hero-project').fill('INVALID');
  await expect(page.locator('oe-hero-island #hero-project-error')).toBeVisible();
  expect(await violations(page), 'zh hero invalid name').toEqual([]);
});

test('all published pages pass axe and expose usable heading anchors', async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== 'chromium',
    'The full-site crawl runs once in Chromium; every template also runs in all browsers above.',
  );
  test.setTimeout(180_000);
  const urls = ledger.pages.map((page) =>
    page.path === '/' ? '/' : '/' + page.path.replace(/^\//, '') + '/',
  );
  urls.push('/404.html');
  for (const url of urls) {
    await page.goto(url);
    expect(await violations(page), url).toEqual([]);
    const anchors = await page.evaluate(() =>
      [...document.querySelectorAll('a.heading-anchor')].map((anchor) => {
        const rect = anchor.getBoundingClientRect();
        return {
          label: anchor.getAttribute('aria-label'),
          after: getComputedStyle(anchor, '::after').content,
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      }),
    );
    for (const anchor of anchors) {
      expect(anchor.label, url + ' heading anchor label').toBeTruthy();
      expect(anchor.after, url + ' heading anchor glyph').toContain('#');
      expect(anchor.width, url + ' heading anchor width').toBeGreaterThanOrEqual(24);
      expect(anchor.height, url + ' heading anchor height').toBeGreaterThanOrEqual(24);
    }
  }
});

test('heading anchors are clickable, hover-visible and visible while focused', async ({ page }) => {
  await page.goto('/core/components/');
  const heading = page.locator('.oe-doc-article h2').first();
  const anchor = heading.locator('a.heading-anchor').first();
  await expect(anchor).toHaveAttribute('aria-label', /^Link to/);
  const box = await anchor.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(24);
  expect(box?.height).toBeGreaterThanOrEqual(24);

  await heading.hover();
  await expect(anchor).toHaveCSS('opacity', '1');
  const href = await anchor.getAttribute('href');
  await anchor.click();
  await expect(page).toHaveURL(new RegExp(href!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'));

  await page.mouse.move(0, 0);
  await anchor.focus();
  await expect(anchor).toHaveCSS('opacity', '1');
});

test('sticky header focus and Tab keep the reading position', async ({ page }) => {
  // At 390px the native mobile-menu disclosure is visible, so WebKit's
  // default Tab order (which skips bare links and buttons) still lands on a
  // sticky header control instead of jumping into the article.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/core/components/');
  await page.evaluate(() => window.scrollTo({ top: 1500, behavior: 'instant' }));
  await page.locator('.oe-header .oe-search-trigger').focus();
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(1500);
  await page.keyboard.press('Tab');
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest('.oe-header')))).toBe(
    true,
  );
  expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(1500);
});

test('Ctrl+K then Escape at mid-page keeps the scroll position', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/changelog/');
  await page.evaluate(() => window.scrollTo({ top: 280, behavior: 'instant' }));
  await page.waitForTimeout(150);
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.locator('dialog.oe-search-dialog')).toBeVisible();
  expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(280);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.oe-search-dialog')).not.toBeVisible();
  expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(280);
});

test('Cmd/Ctrl+K ignores editable fields and modifiers and never stacks dialogs', async ({
  page,
}) => {
  await page.goto('/reference/element/');
  const openDialogs = page.locator('dialog.oe-search-dialog[open]');
  const filter = page.locator('[data-ref-input]');
  await filter.focus();
  await page.keyboard.press('ControlOrMeta+k');
  await expect(openDialogs).toHaveCount(0);

  // Alt/Shift chords and contenteditable targets are ignored; dispatch on a
  // non-editable target so only the modifier guard can reject them.
  await filter.evaluate((element) => {
    for (const init of [
      { key: 'k', ctrlKey: true, altKey: true },
      { key: 'k', metaKey: true, shiftKey: true },
    ]) {
      element.dispatchEvent(
        new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }),
      );
    }
  });
  await expect(openDialogs).toHaveCount(0);
  await page.evaluate(() => {
    for (const init of [
      { key: 'k', ctrlKey: true, altKey: true },
      { key: 'k', metaKey: true, shiftKey: true },
    ]) {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }),
      );
    }
    const editable = document.createElement('div');
    editable.id = 'shortcut-probe';
    editable.contentEditable = 'true';
    editable.textContent = 'draft';
    document.body.append(editable);
    editable.focus();
    editable.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }),
    );
  });
  await expect(openDialogs).toHaveCount(0);
  await page.locator('#shortcut-probe').evaluate((element) => element.remove());

  await page.locator('.oe-doc-title').click();
  await page.keyboard.press('ControlOrMeta+k');
  await expect(openDialogs).toHaveCount(1);
  await page.locator('dialog.oe-search-dialog[open] .oe-search-close').focus();
  await page.keyboard.press('ControlOrMeta+k');
  await expect(openDialogs).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(openDialogs).toHaveCount(0);

  // /404.html hosts two doc-search instances. Opening the body dialog and
  // pressing the chord must not stack the header dialog on top.
  await page.goto('/404.html');
  await page.locator('doc-search').nth(1).locator('button.oe-search-trigger').click();
  await expect(openDialogs).toHaveCount(1);
  const dialogId = await page
    .locator('dialog.oe-search-dialog[open]')
    .evaluate((element) => element.id);
  await page.locator('dialog.oe-search-dialog[open] .oe-search-close').focus();
  await page.keyboard.press('ControlOrMeta+k');
  await expect(openDialogs).toHaveCount(1);
  expect(
    await page.locator('dialog.oe-search-dialog[open]').evaluate((element) => element.id),
  ).toBe(dialogId);
});

test('mobile navigation menu closes on Escape with focus return and on outside click', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/core/components/');
  const menu = page.locator('.oe-site-menu');
  const trigger = page.locator('.oe-menu-trigger');
  await expect(trigger).toHaveAttribute('aria-label', 'Navigation menu');
  await trigger.click();
  await expect
    .poll(() => menu.evaluate((element) => (element as HTMLDetailsElement).open))
    .toBe(true);
  await page.keyboard.press('Escape');
  await expect
    .poll(() => menu.evaluate((element) => (element as HTMLDetailsElement).open))
    .toBe(false);
  await expect(trigger).toBeFocused();

  await trigger.click();
  await expect
    .poll(() => menu.evaluate((element) => (element as HTMLDetailsElement).open))
    .toBe(true);
  await page.mouse.click(5, 500);
  await expect
    .poll(() => menu.evaluate((element) => (element as HTMLDetailsElement).open))
    .toBe(false);
});

test('search dialog keeps scroll, restores native focus and contains backdrop gestures', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/core/components/');
  await page.evaluate(() => window.scrollTo({ top: 1500, behavior: 'instant' }));
  const railLink = page.locator('.oe-doc-rail a').nth(2);
  await railLink.focus();
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(1500);

  await page.keyboard.press('ControlOrMeta+k');
  const dialog = page.locator('dialog.oe-search-dialog');
  await expect(dialog).toBeVisible();
  // The root is not overflow-locked; containment lives on the dialog/backdrop.
  await expect(page.locator('html')).toHaveCSS('overflow', 'visible');
  await expect(dialog).toHaveCSS('overscroll-behavior', 'contain');
  expect(
    await dialog.evaluate((element) => {
      const style = getComputedStyle(element, '::backdrop');
      return { overflow: style.overflow, overscroll: style.overscrollBehavior };
    }),
  ).toEqual({ overflow: 'hidden', overscroll: 'contain' });

  await page.mouse.move(20, 300);
  await page.mouse.wheel(0, 500);
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(1500);

  await page.mouse.click(20, 500);
  await expect(dialog).not.toBeVisible();
  expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(1500);
  await expect(railLink).toBeFocused();
});

test('search light dismiss ignores drags that start inside the dialog', async ({ page }) => {
  await page.goto('/core/components/');
  await page.getByRole('button', { name: /^Search docs/ }).click();
  await page.getByRole('searchbox').fill('routing');
  await expect(page.locator('dialog li').first()).toBeVisible({ timeout: 30_000 });
  const input = await page.getByRole('searchbox').boundingBox();
  expect(input).not.toBeNull();
  await page.mouse.move(input!.x + input!.width - 20, input!.y + input!.height / 2);
  await page.mouse.down();
  await page.mouse.move(5, 5, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('dialog.oe-search-dialog')).toBeVisible();
  await expect(page.getByRole('searchbox')).toHaveValue('routing');
  await page.mouse.click(20, 500);
  await expect(page.locator('dialog.oe-search-dialog')).not.toBeVisible();
});

test('IME-confirming Enter does not submit or navigate the search', async ({ page }) => {
  await page.goto('/core/components/');
  await page.getByRole('button', { name: /^Search docs/ }).click();
  const input = page.getByRole('searchbox');
  await input.fill('routing');
  await expect(page.locator('dialog li').first()).toBeVisible({ timeout: 30_000 });
  const before = page.url();
  const prevented = await input.evaluate((element) => {
    const composing = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
      isComposing: true,
    });
    element.dispatchEvent(composing);
    const legacy = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    Object.defineProperty(legacy, 'keyCode', { value: 229 });
    element.dispatchEvent(legacy);
    return { composing: composing.defaultPrevented, legacy: legacy.defaultPrevented };
  });
  expect(prevented.composing, 'composing Enter must reach the IME').toBe(false);
  expect(prevented.legacy, 'keyCode 229 Enter must reach the IME').toBe(false);
  await page.waitForTimeout(200);
  await expect(page.locator('dialog.oe-search-dialog')).toBeVisible();
  expect(page.url()).toBe(before);

  await input.press('Enter');
  await expect(page).toHaveURL(/\/reference\/router\/$/);
});

test('IME-composing Escape does not dismiss the search dialog or navigate', async ({
  page,
  browserName,
}) => {
  await page.goto('/core/components/');
  const dialog = page.locator('dialog.oe-search-dialog');
  const openSearch = async () => {
    await page.getByRole('button', { name: /^Search docs/ }).click();
    await expect(dialog).toBeVisible();
    await expect(page.getByRole('searchbox')).toBeFocused();
  };
  const sendImeEscape = (mode: 'composing' | 'keyCode' | 'process') =>
    page.getByRole('searchbox').evaluate(
      (element, useMode) =>
        new Promise<{ defaultPrevented: boolean; cancels: boolean[] }>((resolve) => {
          const owner = element.closest('dialog');
          const cancels: boolean[] = [];
          const onCancel = (event: Event) => {
            cancels.push(event.defaultPrevented);
          };
          owner?.addEventListener('cancel', onCancel);
          const event = new KeyboardEvent('keydown', {
            key: useMode === 'process' ? 'Process' : 'Escape',
            code: useMode === 'process' ? 'Escape' : '',
            bubbles: true,
            cancelable: true,
            isComposing: useMode === 'composing',
          });
          if (useMode !== 'composing') Object.defineProperty(event, 'keyCode', { value: 229 });
          element.dispatchEvent(event);
          const defaultPrevented = event.defaultPrevented;
          if (useMode === 'process') {
            // Synthetic WebKit only emits its native close request for an
            // Escape key; explicitly probe the cancel shield armed by Process.
            const cancel = new Event('cancel', { bubbles: true, cancelable: true });
            owner?.dispatchEvent(cancel);
            cancels.push(cancel.defaultPrevented);
          }
          // WebKit dispatches its native close request after the keydown
          // dispatch; wait one task so the shield's preventDefault is visible.
          window.setTimeout(() => {
            owner?.removeEventListener('cancel', onCancel);
            resolve({ defaultPrevented, cancels });
          }, 100);
        }),
      mode,
    );
  const expectComposingEscape = (
    result: { defaultPrevented: boolean; cancels: boolean[] },
    mode: 'composing' | 'keyCode' | 'process',
  ) => {
    // The composing Escape belongs to the IME: the keydown must stay
    // unprevented so the input method can cancel its composition.
    expect(result.defaultPrevented, 'composing Escape must reach the IME').toBe(false);
    if (mode === 'process') {
      expect(result.cancels.length, 'Process Escape arms the cancel shield').toBeGreaterThan(0);
      expect(result.cancels.every(Boolean), 'Process close request prevented').toBe(true);
    } else if (browserName === 'webkit') {
      // WebKit turns it into a native close request; the dialog's cancel
      // shield must prevent that dismissal while keeping the dialog open.
      expect(result.cancels.length, 'WebKit native close request').toBeGreaterThan(0);
      expect(result.cancels.every(Boolean), 'composing close request prevented').toBe(true);
    } else {
      expect(result.cancels, 'no native close request outside WebKit').toEqual([]);
    }
  };

  await openSearch();
  await page.getByRole('searchbox').fill('routing');
  await expect(page.locator('dialog li').first()).toBeVisible({ timeout: 30_000 });
  const before = page.url();

  // WebKit turns a synthetic composing Escape into a native dialog close
  // request after the keydown handler returns; the IME must be allowed to
  // cancel its composition without dismissing the dialog or navigating.
  expectComposingEscape(await sendImeEscape('composing'), 'composing');
  await page.waitForTimeout(200);
  await expect(dialog).toBeVisible();
  expect(page.url()).toBe(before);

  // Safari can report the composing keydown only through keyCode 229.
  expectComposingEscape(await sendImeEscape('keyCode'), 'keyCode');
  await page.waitForTimeout(200);
  await expect(dialog).toBeVisible();
  expect(page.url()).toBe(before);

  // Safari can report a composing Escape only as key "Process" with keyCode
  // 229 and code "Escape"; it must still arm the cancel shield.
  expectComposingEscape(await sendImeEscape('process'), 'process');
  await page.waitForTimeout(200);
  await expect(dialog).toBeVisible();
  expect(page.url()).toBe(before);

  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();

  // The composing guard must not stick: a normal Escape still closes the
  // dialog through the input handler, and through the native close request
  // when focus is on a result link.
  await openSearch();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();

  await openSearch();
  // Clear the previous query and its results first: a stale result list from
  // the earlier open can otherwise be swapped in after ArrowDown focuses it,
  // which would leave focus on the replaced node.
  const searchbox = page.getByRole('searchbox');
  await searchbox.fill('');
  await searchbox.fill('routing');
  await expect(page.locator('dialog li').first()).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('dialog li a').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
});

test('native dialog keeps IME composition Escape/Enter inside the search field', async ({
  page,
  context,
  browserName,
}) => {
  test.skip(
    browserName !== 'chromium',
    'CDP IME composition is Chromium-only; synthetic Enter/keyCode 229 coverage runs in all browsers.',
  );
  const client = await context.newCDPSession(page);
  await page.goto('/core/components/');
  await page.getByRole('button', { name: /^Search docs/ }).click();
  await page.getByRole('searchbox').click();
  await page.getByRole('searchbox').evaluate((element) => {
    const keydowns: {
      key: string;
      isComposing: boolean;
      keyCode: number;
      defaultPrevented: boolean;
    }[] = [];
    (globalThis as { __imeKeydowns?: typeof keydowns }).__imeKeydowns = keydowns;
    element.addEventListener('keydown', (event) => {
      const keyboard = event as KeyboardEvent;
      keydowns.push({
        key: keyboard.key,
        isComposing: keyboard.isComposing,
        keyCode: keyboard.keyCode,
        defaultPrevented: keyboard.defaultPrevented,
      });
    });
  });
  const keydowns = () =>
    page.evaluate(
      () =>
        (
          globalThis as {
            __imeKeydowns?: {
              key: string;
              isComposing: boolean;
              keyCode: number;
              defaultPrevented: boolean;
            }[];
          }
        ).__imeKeydowns ?? [],
    );

  await client.send('Input.imeSetComposition', {
    text: 'routing',
    selectionStart: 7,
    selectionEnd: 7,
  });
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.oe-search-dialog')).toBeVisible();
  // The composition is cancelled (the search field clears) while the dialog
  // stays open, and the composing keydown is left unprevented for the IME.
  await expect(page.getByRole('searchbox')).toHaveValue('');
  const escape = (await keydowns()).findLast((event) => event.key === 'Escape');
  expect(escape, 'composing Escape reaches the input').toBeTruthy();
  expect(escape!.isComposing || escape!.keyCode === 229, 'Escape is an IME event').toBe(true);
  expect(escape!.defaultPrevented, 'composing Escape must stay unprevented').toBe(false);

  await client.send('Input.imeSetComposition', {
    text: 'routing',
    selectionStart: 7,
    selectionEnd: 7,
  });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(250);
  await expect(page.locator('dialog.oe-search-dialog')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/core/components/');
  const enter = (await keydowns()).findLast((event) => event.key === 'Enter');
  expect(enter, 'composing Enter reaches the input').toBeTruthy();
  expect(enter!.isComposing || enter!.keyCode === 229, 'Enter is an IME event').toBe(true);
  expect(enter!.defaultPrevented, 'composing Enter must stay unprevented').toBe(false);

  await page.getByRole('searchbox').fill('routing');
  await expect(page.locator('dialog li').first()).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/reference\/router\/$/);
});

test('search excerpts render only text and mark from Pagefind HTML', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /^Search docs/ }).click();
  await page.getByRole('searchbox').fill('info-card');
  await expect(page.locator('dialog li').first()).toBeVisible({ timeout: 30_000 });
  const excerpt = await page
    .locator('dialog .oe-search-result-excerpt')
    .first()
    .evaluate((element) => ({
      tags: [...new Set([...element.querySelectorAll('*')].map((node) => node.tagName))],
      html: element.innerHTML,
      text: element.textContent || '',
    }));
  expect(excerpt.tags).toEqual(['MARK']);
  expect(excerpt.html).not.toContain('<template');
  expect(excerpt.html).not.toContain('<script');
  expect(excerpt.html).not.toContain('<img');
  expect(excerpt.html).not.toContain('<InfoCard');
  expect(excerpt.text).toContain('<InfoCard');
});

test('theme controls restore System at 320px, sync OS changes, meta and other tabs', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  const systemButton = page.locator('[data-theme-system]');
  await expect(systemButton).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
  const meta = page.locator('meta[name="color-scheme"]');
  await expect(meta).toHaveAttribute('content', 'light dark');

  await page.locator('[data-theme-toggle]').click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(meta).toHaveAttribute('content', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => localStorage.getItem('open-theme'))).toBe('dark');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe(
    'dark',
  );

  // The two-state toggle returns to System when the target matches the OS.
  await page.locator('[data-theme-toggle]').click();
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await expect(meta).toHaveAttribute('content', 'light dark');
  expect(await page.evaluate(() => localStorage.getItem('open-theme'))).toBeNull();
  expect(await page.locator('html').getAttribute('data-theme')).toBeNull();
  await expect(systemButton).toHaveAttribute('aria-pressed', 'true');

  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.locator('[data-theme-toggle]')).toHaveAttribute(
    'aria-label',
    'Switch to light mode',
  );
  await expect(systemButton).toHaveAttribute('aria-pressed', 'true');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await expect(page.locator('[data-theme-toggle]')).toHaveAttribute(
    'aria-label',
    'Switch to dark mode',
  );

  const other = await context.newPage();
  await other.goto('/');
  await page.locator('[data-theme-toggle]').click();
  await expect(other.locator('html')).toHaveClass(/dark/);
  await expect(other.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.locator('[data-theme-system]').click();
  await expect(other.locator('html')).not.toHaveClass(/dark/);
  await expect(other.locator('meta[name="color-scheme"]')).toHaveAttribute('content', 'light dark');
  await other.close();
});

test('without JavaScript, JS-only controls are hidden and fallbacks stay usable', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  try {
    const page = await context.newPage();
    await page.goto('/');
    const home = await page.evaluate(() => {
      const hero = document.querySelector('oe-hero-island');
      const lit = document.querySelector('oe-lit-quote');
      const visibleButtons = [...document.querySelectorAll('button')].filter(
        (button) => button.getClientRects().length > 0,
      );
      return {
        visibleButtons: visibleButtons.length,
        themeDisplay: getComputedStyle(document.querySelector('[data-theme-toggle]')!).display,
        demoDisplay: getComputedStyle(document.querySelector('[data-theme-demo]')!).display,
        heroSeg: hero?.shadowRoot?.querySelector('.seg')
          ? getComputedStyle(hero.shadowRoot.querySelector('.seg')!).display
          : null,
        heroCopy: hero?.shadowRoot?.querySelector('.bar button')
          ? getComputedStyle(hero.shadowRoot.querySelector('.bar button')!).display
          : null,
        litActions: lit?.shadowRoot?.querySelector('.lit-actions')
          ? getComputedStyle(lit.shadowRoot.querySelector('.lit-actions')!).display
          : null,
        searchFallbackVisible:
          document.querySelector('[data-search-fallback]')!.getClientRects().length > 0,
        snapshotVisible:
          document.querySelector('[data-nojs-snapshot]')!.getClientRects().length > 0,
        xrayTabsVisible: document.querySelector('.xray-tabs')!.getClientRects().length > 0,
        xraySourceVisible:
          document.querySelector('[data-xray-panel="source"]')!.getClientRects().length > 0,
        xrayToggleVisible:
          document.querySelector('label[for="xray-snapshot-toggle"]')!.getClientRects().length > 0,
        copyVisible: [...document.querySelectorAll('[data-copy-target]')].some(
          (button) => button.getClientRects().length > 0,
        ),
      };
    });
    expect(home).toEqual({
      visibleButtons: 0,
      themeDisplay: 'none',
      demoDisplay: 'none',
      heroSeg: 'none',
      heroCopy: 'none',
      litActions: 'none',
      searchFallbackVisible: true,
      snapshotVisible: false,
      xrayTabsVisible: true,
      xraySourceVisible: true,
      xrayToggleVisible: true,
      copyVisible: false,
    });

    await page.goto('/core/components/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Components');
    expect(
      await page.locator('[data-search-fallback]').getAttribute('href'),
      'search fallback target',
    ).toBe('/reference/');
    expect(await page.locator('button:visible').count(), 'docs visible buttons').toBe(0);
    expect(await page.locator('.oe-code-copy').count(), 'docs copy controls').toBe(0);

    await page.goto('/404.html');
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await skip.focus();
    await expect(skip).toBeVisible();
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => location.hash)).toBe('#main-content');
    await expect(page.locator('[data-theme-toggle]')).toBeHidden();
  } finally {
    await context.close();
  }
});

test('no-JS fallback HTML passes axe with scripts blocked', async ({ page }) => {
  await page.route('**/*.js', (route) => route.abort());
  await page.route('**/client/**', (route) => route.abort());
  for (const route of ['/', '/core/components/', '/404.html']) {
    await page.goto(route);
    expect(await violations(page), route + ' (scripts blocked)').toEqual([]);
  }
  await page.goto('/');
  await page.locator('label[for="xray-tab-dsd"]').click();
  await expect(page.locator('[data-xray-panel="dsd"]')).toBeVisible();
  expect(await violations(page), 'homepage DSD view (scripts blocked)').toEqual([]);
  await page.locator('label[for="xray-snapshot-toggle"]').click();
  await expect(page.locator('[data-nojs-snapshot]')).toBeVisible();
  expect(await violations(page), 'homepage snapshot (scripts blocked)').toEqual([]);
});

/**
 * ui dogfood — open-dropdown behavioral evidence (#1226).
 *
 * Observed in a real browser on the compiled framework:
 * - trigger click toggles the native popover (pointerdown/click guard:
 *   a second click closes instead of re-opening);
 * - Escape and outside-click light dismiss close it;
 * - focus returns to the trigger after Escape;
 * - the stylesheet pairs the host and popover through one anchor name.
 *
 * The page shell is a shadow-open DSD element, so document-level queries go
 * through the shadow-walker helpers (helpers.ts).
 */
import { expect, type Page, test } from '@playwright/test';
import { deepFirstExpr } from './helpers.ts';

/** Waits until open-dropdown has activated and assigned its anchor pair. */
async function waitForDropdown(page: Page): Promise<void> {
  await page.waitForFunction(
    `customElements.get('open-dropdown') !== undefined && ` +
      `${deepFirstExpr('#main-dropdown')}?.anchorName?.startsWith('--')`,
  );
}

/** True while the dropdown content popover is open (page context). */
const popoverOpenExpr =
  `${deepFirstExpr('#main-dropdown')}?.shadowRoot?.querySelector('.content')` +
  `?.matches(':popover-open') ?? false`;

/** Deepest active element id, descending through open shadow roots. */
function deepActiveId(): string {
  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active?.id ?? '';
}

test.describe('open-dropdown', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/dropdown');
    await waitForDropdown(page);
  });

  test('assigns the anchor identity on the host and keeps the compiled content style-free', async ({
    page,
  }) => {
    const host = page.locator('#main-dropdown');
    const anchorName = await host.evaluate((el) =>
      getComputedStyle(el).getPropertyValue('anchor-name'),
    );
    expect(anchorName).toMatch(/^--open-dropdown-trigger-/);
    expect(await host.evaluate((el) => el.hasAttribute('style'))).toBe(false);
    await expect(host.locator('.content')).toHaveCSS('position-anchor', anchorName);
    const contentHasStyle = () =>
      host.locator('.content').evaluate((el) => el.hasAttribute('style'));
    expect(await contentHasStyle(), 'no inline style while closed').toBe(false);

    await page.locator('#dropdown-trigger').click();
    await expect.poll(() => page.evaluate(popoverOpenExpr)).toBe(true);
    expect(await contentHasStyle(), 'no inline style while open').toBe(false);

    await page.locator('#dropdown-trigger').click();
    await expect.poll(() => page.evaluate(popoverOpenExpr)).toBe(false);
    expect(await contentHasStyle(), 'still none after the close').toBe(false);
  });

  test('closing the popover preserves styles set by the application', async ({ page }) => {
    const content = page.locator('#main-dropdown').locator('.content');
    await page.locator('#dropdown-trigger').click();
    await expect(content).toBeVisible();
    await content.evaluate((el) => el.style.setProperty('--app-marker', 'kept'));
    await page.keyboard.press('Escape');
    await expect(content).toBeHidden();
    await expect(page.locator('#dropdown-trigger')).toHaveAttribute('aria-expanded', 'false');
    expect(await content.evaluate((el) => el.style.getPropertyValue('--app-marker'))).toBe('kept');
  });

  test('open, close, then disconnect/reconnect: the toggle still works (seed surface clean)', async ({
    page,
  }) => {
    // Regression (2026-11-17): the open/close cycle left `style=""` on the
    // content and the reconnect re-claim failed (OEIR_LEAF_CLAIM_MISMATCH),
    // dead component after any such cycle.
    await page.locator('#dropdown-trigger').click();
    await expect.poll(() => page.evaluate(popoverOpenExpr)).toBe(true);
    await page.locator('#dropdown-trigger').click();
    await expect.poll(() => page.evaluate(popoverOpenExpr)).toBe(false);

    await page.evaluate(() => {
      const host = document
        .querySelector('dropdown-page')
        ?.shadowRoot?.querySelector('#main-dropdown') as HTMLElement | null;
      if (!host) throw new Error('host not found');
      const parent = host.parentNode as HTMLElement;
      host.remove();
      parent.appendChild(host);
    });
    // The re-claim must pass and the component must work again.
    await page.locator('#dropdown-trigger').click();
    await expect.poll(() => page.evaluate(popoverOpenExpr)).toBe(true);
    await page.locator('#dropdown-trigger').click();
    await expect.poll(() => page.evaluate(popoverOpenExpr)).toBe(false);
  });

  test('renaming the anchor inside the open window moves the host custom property', async ({
    page,
  }) => {
    const host = page.locator('#main-dropdown');
    await page.locator('#dropdown-trigger').click();
    await expect(host.locator('.content')).toBeVisible();
    const placement = () =>
      host.evaluate((el) => {
        const panel = el.shadowRoot!.querySelector('.content')!;
        const anchor = el.getBoundingClientRect();
        const box = panel.getBoundingClientRect();
        return [
          box.left - anchor.left,
          box.top - anchor.bottom - parseFloat(getComputedStyle(panel).marginTop),
        ];
      });
    expect(await placement()).toEqual([0, 0]);
    await host.evaluate((el) => {
      (el as HTMLElement & { anchorName: string }).anchorName = '--renamed-while-open';
    });
    expect(await host.evaluate((el) => el.hasAttribute('style'))).toBe(false);
    await expect(host).toHaveCSS('anchor-name', '--renamed-while-open');
    await expect(host.locator('.content')).toHaveCSS('position-anchor', '--renamed-while-open');
    expect(await placement()).toEqual([0, 0]);
  });

  test('trigger click toggles the popover open and closed', async ({ page }) => {
    const trigger = page.getByRole('button', { name: 'Menu', expanded: false });
    expect(await page.evaluate(popoverOpenExpr)).toBe(false);
    await expect(trigger).toHaveAttribute('aria-controls', 'dropdown-menu');
    await trigger.click();
    await expect.poll(() => page.evaluate(popoverOpenExpr)).toBe(true);
    await expect(page.getByRole('button', { name: 'Menu', expanded: true })).toBeVisible();
    await expect(page.locator('#menu-item-1')).toBeVisible();
    // The pointerdown light-dismiss guard: the following click must close.
    await page.locator('#dropdown-trigger').click();
    await expect.poll(() => page.evaluate(popoverOpenExpr)).toBe(false);
    await expect(trigger).toBeVisible();
  });

  test('Escape light dismisses and returns focus to the trigger', async ({ page }) => {
    await page.locator('#dropdown-trigger').focus();
    // Keyboard activation has no pointerdown: the click toggles normally.
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(popoverOpenExpr)).toBe(true);

    await page.locator('#menu-item-1').focus();
    await page.keyboard.press('Escape');
    await expect.poll(() => page.evaluate(popoverOpenExpr)).toBe(false);
    // Focus return runs from the popover's queued toggle event.
    await expect.poll(() => page.evaluate(deepActiveId)).toBe('dropdown-trigger');
    await expect(page.locator('#dropdown-trigger')).toHaveAttribute('aria-expanded', 'false');
  });

  test('clicking outside light dismisses the popover', async ({ page }) => {
    await page.locator('#dropdown-trigger').click();
    await expect.poll(() => page.evaluate(popoverOpenExpr)).toBe(true);
    await page.locator('#outside').click();
    await expect.poll(() => page.evaluate(popoverOpenExpr)).toBe(false);
    await expect(page.locator('#dropdown-trigger')).toHaveAttribute('aria-expanded', 'false');
  });

  test('native popover calls and reprojected panels update the actual trigger', async ({
    page,
  }) => {
    const host = page.locator('#main-dropdown');
    const trigger = page.locator('#dropdown-trigger');
    await host.evaluate((node) =>
      node.shadowRoot!.querySelector<HTMLElement>('.content')!.showPopover(),
    );
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await host.evaluate((node) => {
      const panel = document.createElement('div');
      panel.className = 'replacement-panel';
      node.querySelector('#dropdown-menu')!.replaceWith(panel);
    });
    await expect(trigger).toHaveAttribute('aria-controls', /^open-dropdown-content-/);
    expect(
      await trigger.evaluate((node) => {
        const root = node.getRootNode() as ShadowRoot;
        return root.getElementById(node.getAttribute('aria-controls')!)?.className;
      }),
    ).toBe('replacement-panel');
    await host.evaluate((node) =>
      node.shadowRoot!.querySelector<HTMLElement>('.content')!.hidePopover(),
    );
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });
});

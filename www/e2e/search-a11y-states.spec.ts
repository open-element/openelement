/**
 * E2E: open-search dialog a11y across ALL of its content states.
 *
 * The resident gate (`accessibility-gate.spec.ts`) scans the open dialog only
 * with a rendered result set. The pre-results states were unscanned, and the
 * P2 audit found the regression there: the combobox machine exposes the
 * results surface as `role="listbox"`, but in the idle ("Type at least 2
 * characters…") and no-results states it had no `option`/`group` children — an
 * axe `aria-required-children` violation (critical impact) on
 * `#open-search-results`.
 *
 * The fix scopes the machine-owned listbox role to the state that owns
 * options: absent while the idle/no-results message renders (a listbox with no
 * option children is the axe-critical invalid shape), restored when the hit
 * anchors render. This spec pins all three states plus Escape/backdrop focus
 * return, so a regression fails CI instead of shipping.
 */
import { expectAccessible } from './axe.ts';
import { expect, test, type Locator, type Page } from '@playwright/test';

const RESULTS = '#open-search-results';

async function openDialog(page: Page): Promise<Locator> {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.waitForFunction(() => !!customElements.get('open-search'));
  const trigger = page.getByRole('button', { name: 'Search', exact: true });
  await trigger.click();
  await expect(page.getByRole('dialog', { name: 'Search' })).toBeVisible();
  // The native dialog is shown synchronously by showModal(); the machine
  // wiring lands a few microtasks later. Waiting for the machine's open state
  // keeps the dismissal assertions deterministic under parallel workers.
  await expect(page.locator(RESULTS)).toHaveAttribute('data-state', 'open');
  return trigger;
}

test.describe('open-search dialog — a11y for every content state', () => {
  test('idle state (dialog open, no query) has no listbox without options', async ({ page }) => {
    await openDialog(page);
    const results = page.locator(RESULTS);
    // A listbox with no option/group children is the P2 audit's axe-critical
    // shape; the idle message is a status message, not a listbox.
    await expect(results).not.toHaveAttribute('role', 'listbox');
    await expect(results).toContainText('Type at least 2 characters to search');
    await expect(results.locator('[role="option"]')).toHaveCount(0);
    await expectAccessible(page, 'the idle search dialog', 'open-search');
  });

  test('no-results state has no listbox without options', async ({ page }) => {
    await openDialog(page);
    const field = page.getByRole('combobox', { name: 'Search documentation' });
    await field.pressSequentially('zzqxwvv');
    // A rendered no-results message means the Pagefind round has landed.
    await expect(page.locator(RESULTS)).toContainText(/No results found for/iu, {
      timeout: 30_000,
    });
    await expect(page.locator(RESULTS)).not.toHaveAttribute('role', 'listbox');
    await expect(page.locator(RESULTS).locator('[role="option"]')).toHaveCount(0);
    await expectAccessible(page, 'the no-results search dialog', 'open-search');
  });

  test('rendered-results state exposes machine options and stays clean', async ({ page }) => {
    await openDialog(page);
    const field = page.getByRole('combobox', { name: 'Search documentation' });
    await field.pressSequentially('routing');
    const listbox = page.getByRole('listbox', { name: 'Search results' });
    const firstResult = listbox.getByRole('option').first();
    await expect(firstResult).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(RESULTS)).toHaveAttribute('role', 'listbox');
    await expectAccessible(page, 'the results search dialog', 'open-search');
  });

  test('Escape returns focus to the Search trigger', async ({ page }) => {
    const trigger = await openDialog(page);
    await expect(page.getByRole('combobox', { name: 'Search documentation' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Search' })).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('backdrop dismissal returns focus to the Search trigger', async ({ page }) => {
    const trigger = await openDialog(page);
    // The <dialog> is the panel; closedby="any" (plus the controller's pointer
    // fallback where closedBy is unsupported) dismisses on a press and release
    // outside its rect. Click just outside the panel's top-left corner.
    const panel = page.locator('open-search .overlay');
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.click(Math.max(2, box!.x - 8), Math.max(2, box!.y - 8));
    await expect(page.getByRole('dialog', { name: 'Search' })).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});

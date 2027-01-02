/**
 * Clean-slate stylesheet failure resilience: failed light/shadow stylesheet
 * responses never block island definition or Zag activation, never get
 * replaced by runtime style nodes or constructable sheets, and are never
 * re-fetched through an island-side adapter.
 */
import { expect, test } from '@playwright/test';
import {
  defineEveryIsland,
  deliveryState,
  hrefSignature,
  installRecorder,
  readRecorder,
} from './kr2-testlib.ts';

for (const mode of ['http-500', 'network-abort'] as const) {
  test(`Q2: a ${mode} stylesheet failure is never rewritten as ready`, async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await installRecorder(page);
    const failedResponses: number[] = [];
    page.on('response', (response) => {
      if (response.url().endsWith('.css')) failedResponses.push(response.status());
    });
    const failedRequests: string[] = [];
    page.on('requestfailed', (request) => {
      if (!request.url().endsWith('.css')) return;
      failedRequests.push(request.failure()?.errorText ?? 'failed');
    });
    await page.route('**/*.css', async (route) => {
      if (mode === 'http-500') await route.fulfill({ status: 500, body: '' });
      else await route.abort('failed');
    });

    await page.goto('/combobox', { waitUntil: 'load' });
    await defineEveryIsland(page);
    const atLoad = await deliveryState(page);

    if (mode === 'http-500') {
      expect(failedResponses.filter((status) => status === 500).length).toBeGreaterThan(0);
    } else {
      expect(failedRequests.length).toBeGreaterThan(0);
    }

    // Definition and activation are independent of stylesheet readiness.
    const input = page.locator('zag-combobox-light input[data-part="input"]');
    await input.click();
    await input.pressSequentially('or');
    await page.keyboard.press('ArrowDown');
    await expect(input).toHaveAttribute(
      'aria-activedescendant',
      'combobox:light-fruit:option:orange',
    );
    await page.keyboard.press('Enter');
    await expect(input).toHaveValue('Orange');

    const shadowInput = page.locator(
      'zag-combobox[machine-id="shadow-a"] input[data-part="input"]',
    );
    await expect(shadowInput).toHaveAttribute('role', 'combobox');

    const settled = await deliveryState(page);
    const recorder = await readRecorder(page);
    expect(recorder.cssFetches, 'a failed link must not fall back to fetch').toEqual([]);
    expect(recorder.rejects).toEqual([]);
    expect(pageErrors).toEqual([]);

    expect(hrefSignature(settled.headLinks)).toBe(hrefSignature(atLoad.headLinks));
    expect(hrefSignature(settled.shadowA)).toBe(hrefSignature(atLoad.shadowA));
    expect(hrefSignature(settled.shadowB)).toBe(hrefSignature(atLoad.shadowB));
    expect(settled.headLinks.length).toBeGreaterThan(0);
    expect(settled.shadowA.map((link) => link.href)).toEqual([
      '/client/assets/oe-zag-combobox.css',
    ]);
    expect(settled.shadowB.map((link) => link.href)).toEqual([
      '/client/assets/oe-zag-combobox.css',
    ]);
    expect(settled.shadowA).toHaveLength(1);
    expect(settled.shadowB).toHaveLength(1);
    expect(settled.lightShadowRoot).toBe(false);
    expect(settled.lightHostLinkCount).toBe(0);
    expect(settled.inlineFallbacks).toBe(0);
    expect(settled.runtimeStyleNodes).toBe(0);
    expect(settled.adoptedSheets).toEqual({ document: 0, shadowA: 0, shadowB: 0 });
    await expect(input).toHaveAttribute('role', 'combobox');
  });
}
